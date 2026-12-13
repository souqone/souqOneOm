import {
  buildInterestProfile,
  decayedWeight,
  EMPTY_PROFILE,
  finalScore,
  haversineKm,
  isProfileEmpty,
  mergeCandidatePools,
  personalMultiplier,
  priceBandKey,
  RankCandidate,
  ScoredCandidate,
  scoreCandidates,
} from './feed-personalization';
import {
  arrangeFeed,
  ArrangedCard,
  FeedStrip,
  insertStrips,
  isFresh,
  pickNearYou,
  pickQuickPicks,
} from './feed-slots';
import { MAX_PERSONAL_MULTIPLIER, SLOT_RULES, STRIP_RULES } from './feed-ranking.config';

const NOW = new Date('2026-12-13T12:00:00.000Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

let seq = 0;
function cand(over: Partial<RankCandidate> = {}): RankCandidate {
  seq++;
  const entityId = over.entityId ?? `id${seq}`;
  const entityType = over.entityType ?? 'LISTING';
  return {
    key: `${entityType}:${entityId}`,
    entityType,
    entityId,
    sellerId: `seller${seq}`,
    section: 'cars',
    subKey: null,
    modelKey: null,
    governorateId: null,
    wilayaId: null,
    latitude: null,
    longitude: null,
    price: null,
    imageCount: 1,
    publishedAt: new Date(NOW.getTime() - 5 * DAY),
    qualityScore: 0.5,
    baseScore: 0.5,
    freshSlotEligible: true,
    ...over,
  };
}

function scored(over: Partial<RankCandidate> & { finalScore?: number } = {}): ScoredCandidate {
  const c = cand(over);
  return { ...c, finalScore: over.finalScore ?? c.baseScore };
}

/** Candidates strongest first, as scoreCandidates returns them. */
function ranked(list: ScoredCandidate[]): ScoredCandidate[] {
  return [...list].sort((a, b) => b.finalScore - a.finalScore);
}

describe('home feed personalization (plan 4.2)', () => {
  it('halves an interest every 14 days', () => {
    expect(decayedWeight(8, NOW, NOW)).toBe(8);
    expect(decayedWeight(8, new Date(NOW.getTime() - 14 * DAY), NOW)).toBeCloseTo(4, 6);
    expect(decayedWeight(8, new Date(NOW.getTime() - 28 * DAY), NOW)).toBeCloseTo(2, 6);
  });

  it('scales each dimension to 0..1 and orders sections by interest', () => {
    const p = buildInterestProfile(
      [
        { dimension: 'section', key: 'cars', weight: 10, updatedAt: NOW },
        { dimension: 'section', key: 'parts', weight: 5, updatedAt: NOW },
        { dimension: 'brand', key: 'Toyota', weight: 4, updatedAt: NOW },
        { dimension: 'service_type', key: 'MAINTENANCE', weight: 2, updatedAt: NOW },
        { dimension: 'price_band', key: 'cars:3000', weight: 3, updatedAt: NOW },
        { dimension: 'model', key: 'Camry', weight: 9, updatedAt: NOW },
      ],
      NOW,
    );
    expect(p.section.get('cars')).toBe(1);
    expect(p.section.get('parts')).toBe(0.5);
    expect(p.topSections).toEqual(['cars', 'parts']);
    expect(p.sub.get('Toyota')).toBe(1);
    expect(p.sub.get('MAINTENANCE')).toBe(0.5);
    expect(p.priceBand.get('cars:3000')).toBe(1);
    expect(p.sub.has('Camry')).toBe(false);
  });

  it('drops a key whose weight ends at zero or below (later "not interested")', () => {
    const p = buildInterestProfile(
      [
        { dimension: 'section', key: 'cars', weight: 5, updatedAt: NOW },
        { dimension: 'section', key: 'cars', weight: -10, updatedAt: NOW },
        { dimension: 'section', key: 'buses', weight: 2, updatedAt: NOW },
      ],
      NOW,
    );
    expect(p.section.has('cars')).toBe(false);
    expect(p.section.get('buses')).toBe(1);
  });

  it('treats no rows as an empty profile', () => {
    expect(isProfileEmpty(buildInterestProfile([], NOW))).toBe(true);
    expect(isProfileEmpty(EMPTY_PROFILE)).toBe(true);
  });

  it('puts prices in bands per section and skips listings with no price', () => {
    expect(priceBandKey('cars', 4500)).toBe('cars:3000');
    expect(priceBandKey('equipment', 4500)).toBe('equipment:3000');
    expect(priceBandKey('parts', 20)).toBe('parts:0');
    expect(priceBandKey('cars', 25_000)).toBe('cars:20000');
    expect(priceBandKey('cars', null)).toBeNull();
    expect(priceBandKey('cars', 0)).toBeNull();
  });

  it('adds interest and proximity on top of base', () => {
    const profile = buildInterestProfile(
      [
        { dimension: 'section', key: 'cars', weight: 1, updatedAt: NOW },
        { dimension: 'brand', key: 'Toyota', weight: 1, updatedAt: NOW },
      ],
      NOW,
    );
    const c = cand({ baseScore: 0.5, subKey: 'Toyota', governorateId: 1, wilayaId: 7 });
    // 1 + 0.6 + 0.3 = 1.9, no location yet
    expect(personalMultiplier(c, profile, { governorateId: null, wilayaId: null })).toBeCloseTo(1.9, 6);
    expect(finalScore(c, profile, { governorateId: null, wilayaId: null })).toBeCloseTo(0.95, 6);
    // same governorate, other wilaya: 1.9 x 1.08 = 2.052, capped at 2
    expect(personalMultiplier(c, profile, { governorateId: 1, wilayaId: 8 })).toBe(MAX_PERSONAL_MULTIPLIER);
  });

  it('gives same wilaya 1.15 and same governorate 1.08 with no interests', () => {
    const c = cand({ governorateId: 1, wilayaId: 7 });
    expect(personalMultiplier(c, EMPTY_PROFILE, { governorateId: 1, wilayaId: 7 })).toBeCloseTo(1.15, 6);
    expect(personalMultiplier(c, EMPTY_PROFILE, { governorateId: 1, wilayaId: 9 })).toBeCloseTo(1.08, 6);
    expect(personalMultiplier(c, EMPTY_PROFILE, { governorateId: 2, wilayaId: null })).toBe(1);
  });

  it('never more than doubles a score', () => {
    const profile = buildInterestProfile(
      [
        { dimension: 'section', key: 'cars', weight: 1, updatedAt: NOW },
        { dimension: 'brand', key: 'Toyota', weight: 1, updatedAt: NOW },
        { dimension: 'price_band', key: 'cars:3000', weight: 1, updatedAt: NOW },
      ],
      NOW,
    );
    const c = cand({ subKey: 'Toyota', price: 4000, wilayaId: 1, governorateId: 1 });
    expect(personalMultiplier(c, profile, { governorateId: 1, wilayaId: 1 })).toBe(2);
  });

  it('sorts by final score, then newer, then key, the same way every time', () => {
    const a = cand({ entityId: 'a', baseScore: 0.4 });
    const b = cand({ entityId: 'b', baseScore: 0.4, publishedAt: new Date(NOW.getTime() - DAY) });
    const c = cand({ entityId: 'c', baseScore: 0.9 });
    const d = cand({ entityId: 'd', baseScore: 0.4 });
    const out = scoreCandidates([a, b, c, d], EMPTY_PROFILE, { governorateId: null, wilayaId: null });
    expect(out.map((x) => x.entityId)).toEqual(['c', 'b', 'a', 'd']);
  });

  it('joins pools without repeating a listing', () => {
    const a = cand({ entityId: 'a' });
    const b = cand({ entityId: 'b' });
    const c = cand({ entityId: 'c' });
    expect(mergeCandidatePools([[a, b], [b, c], [a]]).map((x) => x.entityId)).toEqual(['a', 'b', 'c']);
  });

  it('measures distance in km', () => {
    // Muttrah to Al Seeb is about 40 km.
    const km = haversineKm(23.617, 58.567, 23.68028, 58.1825);
    expect(km).toBeGreaterThan(35);
    expect(km).toBeLessThan(45);
    expect(haversineKm(23, 58, 23, 58)).toBe(0);
  });
});

function sections(cards: ArrangedCard[]): string[] {
  return cards.map((c) => c.candidate.section);
}

function assertDiversity(cards: ArrangedCard[]): void {
  for (let i = SLOT_RULES.maxSameSectionRun; i < cards.length; i++) {
    const run = cards.slice(i - SLOT_RULES.maxSameSectionRun, i + 1).map((c) => c.candidate.section);
    expect(new Set(run).size).toBeGreaterThan(1);
  }
  for (let i = 0; i < cards.length; i++) {
    const window = cards.slice(Math.max(0, i - SLOT_RULES.sellerWindow + 1), i + 1);
    const sellers = window.map((c) => c.candidate.sellerId);
    expect(new Set(sellers).size).toBe(sellers.length);
  }
}

/** Small cards between two non-small cards come in pairs. */
function assertSmallPairs(cards: ArrangedCard[]): void {
  let run = 0;
  for (const c of cards) {
    if (c.layout === 'large') {
      expect(run % 2).toBe(0);
      run = 0;
    } else run++;
  }
}

function mixedPool(n: number): ScoredCandidate[] {
  const secs = ['cars', 'buses', 'equipment', 'parts', 'services', 'operators'];
  const out: ScoredCandidate[] = [];
  for (let i = 0; i < n; i++) {
    out.push(
      scored({
        entityId: `m${i}`,
        section: secs[i % secs.length],
        sellerId: `s${i % 17}`,
        imageCount: i % 3 === 0 ? 4 : 1,
        qualityScore: i % 3 === 0 ? 0.8 : 0.4,
        finalScore: 1 - i / (n + 1),
      }),
    );
  }
  return out;
}

describe('home feed slots (plan 4.4)', () => {
  it('keeps every card when diversity can be met, with no repeats', () => {
    const pool = mixedPool(120);
    const { cards } = arrangeFeed(pool, { now: NOW, limit: 300 });
    expect(cards).toHaveLength(120);
    expect(new Set(cards.map((c) => c.candidate.key)).size).toBe(120);
    assertDiversity(cards);
    assertSmallPairs(cards);
  });

  it('never places more than two cards in a row from one section when another is left', () => {
    const pool = ranked([
      ...Array.from({ length: 10 }, (_, i) => scored({ section: 'cars', finalScore: 0.9 - i / 100 })),
      ...Array.from({ length: 5 }, (_, i) => scored({ section: 'parts', finalScore: 0.5 - i / 100 })),
    ]);
    const { cards } = arrangeFeed(pool, { now: NOW, limit: 15 });
    const s = sections(cards).slice(0, 15);
    expect(s.slice(0, 3)).toEqual(['cars', 'cars', 'parts']);
    expect(cards).toHaveLength(15);
  });

  it('keeps one seller out of any six cards in a row when it can', () => {
    const pool = ranked([
      scored({ sellerId: 'big', section: 'cars', finalScore: 0.99 }),
      scored({ sellerId: 'big', section: 'parts', finalScore: 0.98 }),
      ...Array.from({ length: 10 }, (_, i) =>
        scored({ sellerId: `x${i}`, section: i % 2 ? 'buses' : 'services', finalScore: 0.5 - i / 100 }),
      ),
    ]);
    const { cards } = arrangeFeed(pool, { now: NOW, limit: 12 });
    const positions = cards.map((c, i) => (c.candidate.sellerId === 'big' ? i : -1)).filter((i) => i >= 0);
    expect(positions).toHaveLength(2);
    expect(positions[1] - positions[0]).toBeGreaterThanOrEqual(SLOT_RULES.sellerWindow);
  });

  it('places the best card anyway when every card left breaks a rule', () => {
    const pool = ranked(
      Array.from({ length: 6 }, (_, i) => scored({ sellerId: 'one', section: 'cars', finalScore: 1 - i / 10 })),
    );
    const { cards } = arrangeFeed(pool, { now: NOW, limit: 10 });
    expect(cards).toHaveLength(6);
  });

  it('puts a large card at 0, 5, 10 when one qualifies, from a section other than the last large', () => {
    const pool = mixedPool(60);
    const { cards } = arrangeFeed(pool, { now: NOW, limit: 30 });
    const larges = cards.map((c, i) => (c.layout === 'large' ? i : -1)).filter((i) => i >= 0);
    expect(larges.slice(0, 3)).toEqual([0, 5, 10]);
    for (const i of larges) {
      expect(cards[i].candidate.imageCount).toBeGreaterThanOrEqual(SLOT_RULES.largeMinImages);
      expect(cards[i].candidate.qualityScore).toBeGreaterThanOrEqual(SLOT_RULES.largeMinQuality);
    }
    for (let k = 1; k < larges.length; k++) {
      expect(cards[larges[k]].candidate.section).not.toBe(cards[larges[k - 1]].candidate.section);
    }
  });

  it('uses four small cards when no card can be large, so small cards still pair up', () => {
    const pool = ranked([
      ...Array.from({ length: 8 }, (_, i) =>
        scored({ section: i % 2 ? 'cars' : 'parts', imageCount: 1, finalScore: 0.9 - i / 100 }),
      ),
      scored({ section: 'buses', imageCount: 5, qualityScore: 0.9, finalScore: 0.1 }),
    ]);
    const { cards } = arrangeFeed(pool, { now: NOW, limit: 20 });
    // The only large-eligible card is weakest but still opens the first block.
    expect(cards[0].layout).toBe('large');
    expect(cards.slice(1).every((c) => c.layout === 'small')).toBe(true);
    assertSmallPairs(cards);
  });

  it('gives one card in every ten to a fresh listing from a trusted seller (G28)', () => {
    const old = Array.from({ length: 40 }, (_, i) =>
      scored({
        entityId: `old${i}`,
        section: ['cars', 'buses', 'parts', 'services'][i % 4],
        finalScore: 0.9 - i / 1000,
      }),
    );
    const fresh = scored({
      entityId: 'fresh',
      section: 'equipment',
      publishedAt: new Date(NOW.getTime() - 2 * HOUR),
      finalScore: 0.01,
    });
    const untrusted = scored({
      entityId: 'untrusted',
      section: 'operators',
      publishedAt: new Date(NOW.getTime() - HOUR),
      freshSlotEligible: false,
      finalScore: 0.02,
    });
    const { cards } = arrangeFeed(ranked([...old, fresh, untrusted]), { now: NOW, limit: 20 });
    const freshAt = cards.findIndex((c) => c.candidate.entityId === 'fresh');
    expect(freshAt).toBe(SLOT_RULES.freshEvery - 1);
    expect(cards.slice(0, 20).some((c) => c.candidate.entityId === 'untrusted')).toBe(false);
    expect(isFresh(untrusted, NOW)).toBe(false);
  });

  it('skips excluded keys and carries the rules on into the next batch (G20)', () => {
    const pool = mixedPool(40);
    const first = arrangeFeed(pool, { now: NOW, limit: 13 });
    const shown = new Set(first.cards.map((c) => c.candidate.key));
    const second = arrangeFeed(pool, { now: NOW, limit: 100, exclude: shown, state: first.state });
    expect(second.cards.some((c) => shown.has(c.candidate.key))).toBe(false);
    const all = [...first.cards, ...second.cards];
    expect(all).toHaveLength(40);
    assertDiversity(all);
    assertSmallPairs(all);
  });

  it('stops at the limit', () => {
    expect(arrangeFeed(mixedPool(50), { now: NOW, limit: 7 }).cards).toHaveLength(7);
    expect(arrangeFeed([], { now: NOW, limit: 7 }).cards).toHaveLength(0);
  });
});

describe('home feed strips (plan 4.5)', () => {
  it('quick picks keeps order, skips excluded keys and takes at most two per seller', () => {
    const list = [
      scored({ entityId: 'q1', sellerId: 'a' }),
      scored({ entityId: 'q2', sellerId: 'a' }),
      scored({ entityId: 'q3', sellerId: 'a' }),
      scored({ entityId: 'q4', sellerId: 'b' }),
    ];
    const out = pickQuickPicks(list, new Set(['LISTING:q2']));
    expect(out.map((c) => c.entityId)).toEqual(['q1', 'q3', 'q4']);
    const many = Array.from({ length: 30 }, (_, i) => scored({ sellerId: `z${i}` }));
    expect(pickQuickPicks(many)).toHaveLength(STRIP_RULES.quickPicksSize);
  });

  it('near you takes the nearest services within the radius', () => {
    const near = scored({ entityId: 'n1', section: 'services', latitude: 23.62, longitude: 58.57 });
    const nearer = scored({ entityId: 'n2', section: 'services', latitude: 23.6171, longitude: 58.5671 });
    const far = scored({ entityId: 'f', section: 'services', latitude: 17.02, longitude: 54.09 });
    const out = pickNearYou([near, far, nearer], { latitude: 23.617, longitude: 58.567, governorateId: null });
    expect(out.map((c) => c.entityId)).toEqual(['n2', 'n1']);
  });

  it('near you falls back to the governorate, then to nothing', () => {
    const inGov = scored({ entityId: 'g', section: 'services', governorateId: 3 });
    const other = scored({ entityId: 'o', section: 'services', governorateId: 4 });
    expect(
      pickNearYou([inGov, other], { latitude: null, longitude: null, governorateId: 3 }).map((c) => c.entityId),
    ).toEqual(['g']);
    // A point with nothing in range falls back to the governorate too.
    expect(
      pickNearYou([inGov, other], { latitude: 26.18, longitude: 56.25, governorateId: 3 }).map((c) => c.entityId),
    ).toEqual(['g']);
    expect(pickNearYou([inGov], { latitude: null, longitude: null, governorateId: null })).toEqual([]);
  });

  function cardsOf(layouts: Array<'large' | 'small'>): ArrangedCard[] {
    return layouts.map((layout) => ({ candidate: scored(), layout }));
  }
  const strip = (type: FeedStrip['type']): FeedStrip => ({ type, cards: [scored()] });

  it('puts near you after the second row and quick picks after the fifth', () => {
    // rows: L | s s | s s | L | s s | s s
    const cards = cardsOf(['large', 'small', 'small', 'small', 'small', 'large', 'small', 'small', 'small', 'small']);
    const out = insertStrips(cards, { nearYou: strip('near_you'), quickPicks: strip('quick_picks') });
    const at = (t: string) => out.findIndex((e) => e.kind === 'strip' && e.strip.type === t);
    expect(at('near_you')).toBe(3);
    expect(at('quick_picks')).toBe(9);
    expect(out).toHaveLength(12);
  });

  it('never splits a pair of small cards and leaves empty strips out', () => {
    const cards = cardsOf(['small', 'small', 'small', 'small', 'small', 'small']);
    const out = insertStrips(cards, { nearYou: strip('near_you'), quickPicks: { type: 'quick_picks', cards: [] } });
    expect(out.map((e) => e.kind)).toEqual(['card', 'card', 'card', 'card', 'strip', 'card', 'card']);
  });

  it('puts a strip at the end when the page is shorter', () => {
    const out = insertStrips(cardsOf(['large']), { nearYou: null, quickPicks: strip('quick_picks') });
    expect(out.map((e) => e.kind)).toEqual(['card', 'strip']);
  });
});
