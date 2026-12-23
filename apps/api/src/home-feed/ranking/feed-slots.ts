import { MODULE_RULES, SLOT_RULES } from './feed-ranking.config';
import { haversineKm, RankCandidate, ScoredCandidate } from './feed-personalization';

/**
 * Slot order for the home feed (plan 4.4, decision D7, G20, G28). Pure: takes
 * scored candidates, strongest first, and returns the order the session keeps.
 */

export type CardLayout = 'large' | 'small';

export interface ArrangedCard {
  candidate: ScoredCandidate;
  layout: CardLayout;
}

/**
 * What the rules need to know about the cards already placed, so a second batch
 * after the first 300 (G20) carries on without breaking them.
 */
export interface ArrangeState {
  /** Last cards placed, newest last, at most SLOT_RULES.sellerWindow. */
  recent: Array<{ section: string; sellerId: string }>;
  lastLargeSection: string | null;
  /** Cards placed since the last fresh one. */
  sinceFresh: number;
  /** Small cards still to place before the next large slot. */
  smallsLeftInBlock: number;
}

export const INITIAL_ARRANGE_STATE: ArrangeState = {
  recent: [],
  lastLargeSection: null,
  sinceFresh: 0,
  smallsLeftInBlock: 0,
};

export interface ArrangeOptions {
  now: Date;
  /** Most cards to place. */
  limit: number;
  /** False inside one section, where the rules that keep sections apart have nothing to choose between. */
  mixSections: boolean;
  /** Keys never to place: cards already shown in the session, module cards. */
  exclude?: ReadonlySet<string>;
  state?: ArrangeState;
}

export interface ArrangeResult {
  cards: ArrangedCard[];
  state: ArrangeState;
}

const SMALLS_PER_BLOCK = SLOT_RULES.largeEvery - 1;

export function isFresh(c: ScoredCandidate, now: Date): boolean {
  const ageHours = (now.getTime() - c.publishedAt.getTime()) / 3_600_000;
  return c.freshSlotEligible && ageHours >= 0 && ageHours < SLOT_RULES.freshMaxAgeHours;
}

export function isLargeEligible(c: ScoredCandidate): boolean {
  return c.imageCount >= SLOT_RULES.largeMinImages && c.qualityScore >= SLOT_RULES.largeMinQuality;
}

function breaksSectionRun(c: ScoredCandidate, recent: ArrangeState['recent']): boolean {
  const n = SLOT_RULES.maxSameSectionRun;
  if (recent.length < n) return false;
  for (let i = recent.length - n; i < recent.length; i++) {
    if (recent[i].section !== c.section) return false;
  }
  return true;
}

function breaksSellerWindow(c: ScoredCandidate, recent: ArrangeState['recent']): boolean {
  const from = Math.max(0, recent.length - (SLOT_RULES.sellerWindow - 1));
  for (let i = from; i < recent.length; i++) {
    if (recent[i].sellerId === c.sellerId) return true;
  }
  return false;
}

/**
 * Places up to `limit` cards. A block is one large card and four small ones;
 * when no card can be large, the block is four small cards, so the small cards
 * between two large ones always come in pairs (contract section 4). Only the
 * very last block of the whole feed can end on a single small card.
 *
 * Diversity is kept whenever some card allows it: no more than two cards in a
 * row from one section and no two large cards running from the same one (when
 * sections mix), one seller at most once in any six cards. When every
 * card left breaks a rule, the best one is placed anyway, so no card is dropped.
 * One card in every ten is a fresh listing (under 24 hours, G28 seller) when
 * one is left.
 */
export function arrangeFeed(scored: readonly ScoredCandidate[], opts: ArrangeOptions): ArrangeResult {
  const exclude = opts.exclude ?? new Set<string>();
  const prev = opts.state ?? INITIAL_ARRANGE_STATE;
  const state: ArrangeState = {
    recent: [...prev.recent],
    lastLargeSection: prev.lastLargeSection,
    sinceFresh: prev.sinceFresh,
    smallsLeftInBlock: prev.smallsLeftInBlock,
  };
  const used = new Array<boolean>(scored.length).fill(false);
  let remaining = 0;
  for (let i = 0; i < scored.length; i++) {
    if (exclude.has(scored[i].key)) used[i] = true;
    else remaining++;
  }
  const cards: ArrangedCard[] = [];

  const find = (accept: (c: ScoredCandidate) => boolean): number => {
    for (let i = 0; i < scored.length; i++) {
      if (!used[i] && accept(scored[i])) return i;
    }
    return -1;
  };

  const place = (index: number, layout: CardLayout): void => {
    const c = scored[index];
    used[index] = true;
    remaining--;
    cards.push({ candidate: c, layout });
    state.recent.push({ section: c.section, sellerId: c.sellerId });
    if (state.recent.length > SLOT_RULES.sellerWindow) state.recent.shift();
    state.sinceFresh = isFresh(c, opts.now) ? 0 : state.sinceFresh + 1;
    if (layout === 'large') state.lastLargeSection = c.section;
  };

  const { mixSections } = opts;
  const diverse = (c: ScoredCandidate) =>
    !(mixSections && breaksSectionRun(c, state.recent)) && !breaksSellerWindow(c, state.recent);
  const mayBeLarge = (c: ScoredCandidate) =>
    isLargeEligible(c) && !(mixSections && c.section === state.lastLargeSection) && diverse(c);

  while (cards.length < opts.limit && remaining > 0) {
    if (state.smallsLeftInBlock === 0) {
      // Start of a block: try a large card, never relaxing its rules.
      const large = find(mayBeLarge);
      state.smallsLeftInBlock = SMALLS_PER_BLOCK;
      if (large >= 0) {
        place(large, 'large');
        continue;
      }
    }

    const freshDue = state.sinceFresh >= SLOT_RULES.freshEvery - 1;
    let index = -1;
    if (freshDue) index = find((c) => isFresh(c, opts.now) && diverse(c));
    if (index < 0) index = find(diverse);
    if (index < 0) index = find((c) => !breaksSellerWindow(c, state.recent));
    if (index < 0) index = find(() => true);
    if (index < 0) break;
    place(index, 'small');
    state.smallsLeftInBlock--;
  }

  return { cards, state };
}

/**
 * "Quick picks" (plan 4.5): the first ones of a list that comes in its own order, at most two per
 * seller. Called again with what it returned to fill the places left from another list.
 */
export function pickQuickPicks(
  ordered: readonly RankCandidate[],
  exclude: ReadonlySet<string> = new Set(),
  picked: readonly RankCandidate[] = [],
): RankCandidate[] {
  const perSeller = new Map<string, number>();
  for (const c of picked) perSeller.set(c.sellerId, (perSeller.get(c.sellerId) ?? 0) + 1);
  const out = [...picked];
  for (const c of ordered) {
    if (out.length >= MODULE_RULES.size) break;
    if (exclude.has(c.key)) continue;
    const n = perSeller.get(c.sellerId) ?? 0;
    if (n >= MODULE_RULES.quickPicksMaxPerSeller) continue;
    perSeller.set(c.sellerId, n + 1);
    out.push(c);
  }
  return out;
}

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

/** "Near you" with a point (plan 4.5): the nearest listings within the radius, nearest first. */
export function pickNearest(candidates: readonly RankCandidate[], point: GeoPoint): RankCandidate[] {
  return candidates
    .flatMap((c) =>
      c.latitude === null || c.longitude === null
        ? []
        : [{ c, km: haversineKm(point.latitude, point.longitude, c.latitude, c.longitude) }],
    )
    .filter(({ km }) => km <= MODULE_RULES.nearbyRadiusKm)
    .sort((a, b) => a.km - b.km || b.c.baseScore - a.c.baseScore || a.c.key.localeCompare(b.c.key))
    .slice(0, MODULE_RULES.size)
    .map(({ c }) => c);
}

/** "Near you" without a point: the viewer's wilaya first, each part in the order it came. */
export function pickInWilayaFirst(candidates: readonly RankCandidate[], wilayaId: number | null): RankCandidate[] {
  const inWilaya = (c: RankCandidate) => wilayaId !== null && c.wilayaId === wilayaId;
  return [...candidates.filter(inWilaya), ...candidates.filter((c) => !inWilaya(c))].slice(0, MODULE_RULES.size);
}
