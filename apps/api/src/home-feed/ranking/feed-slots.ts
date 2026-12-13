import { SLOT_RULES, STRIP_RULES } from './feed-ranking.config';
import { haversineKm, ScoredCandidate } from './feed-personalization';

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
  /** Keys never to place: cards already shown in the session, strip cards. */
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
 * row from one section, one seller at most once in any six cards. When every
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

  const diverse = (c: ScoredCandidate) =>
    !breaksSectionRun(c, state.recent) && !breaksSellerWindow(c, state.recent);

  while (cards.length < opts.limit && remaining > 0) {
    if (state.smallsLeftInBlock === 0) {
      // Start of a block: try a large card, never relaxing its rules.
      const large = find(
        (c) => isLargeEligible(c) && c.section !== state.lastLargeSection && diverse(c),
      );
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

/** A strip and its cards; a strip with no cards is never sent. */
export interface FeedStrip {
  type: 'near_you' | 'quick_picks';
  cards: ScoredCandidate[];
}

export type FeedEntry =
  | { kind: 'card'; card: ArrangedCard }
  | { kind: 'strip'; strip: FeedStrip };

/**
 * "Quick picks" (plan 4.5): the candidates come ordered by favorites and chats
 * of the last 7 days; at most two per seller.
 */
export function pickQuickPicks(
  ordered: readonly ScoredCandidate[],
  exclude: ReadonlySet<string> = new Set(),
): ScoredCandidate[] {
  const perSeller = new Map<string, number>();
  const out: ScoredCandidate[] = [];
  for (const c of ordered) {
    if (out.length >= STRIP_RULES.quickPicksSize) break;
    if (exclude.has(c.key)) continue;
    const n = perSeller.get(c.sellerId) ?? 0;
    if (n >= STRIP_RULES.quickPicksMaxPerSeller) continue;
    perSeller.set(c.sellerId, n + 1);
    out.push(c);
  }
  return out;
}

export interface NearYouViewer {
  latitude: number | null;
  longitude: number | null;
  governorateId: number | null;
}

/**
 * "Near you" (plan 4.5): services nearest to the viewer's point within the
 * radius; with no point, services in the viewer's governorate by score; with
 * neither, nothing.
 */
export function pickNearYou(
  services: readonly ScoredCandidate[],
  viewer: NearYouViewer,
  exclude: ReadonlySet<string> = new Set(),
): ScoredCandidate[] {
  const pool = services.filter((c) => !exclude.has(c.key));
  if (viewer.latitude !== null && viewer.longitude !== null) {
    const lat = viewer.latitude;
    const lng = viewer.longitude;
    const near = pool
      .filter((c) => c.latitude !== null && c.longitude !== null)
      .map((c) => ({ c, km: haversineKm(lat, lng, c.latitude as number, c.longitude as number) }))
      .filter((x) => x.km <= STRIP_RULES.nearYouRadiusKm)
      .sort((a, b) => a.km - b.km || b.c.finalScore - a.c.finalScore || a.c.key.localeCompare(b.c.key))
      .map((x) => x.c);
    if (near.length > 0) return near.slice(0, STRIP_RULES.nearYouSize);
  }
  if (viewer.governorateId !== null) {
    return pool
      .filter((c) => c.governorateId === viewer.governorateId)
      .slice(0, STRIP_RULES.nearYouSize);
  }
  return [];
}

/**
 * Puts the strips into the first page after the given number of rows. A large
 * card is one row and two small cards are one row. When the page is shorter,
 * the strip goes at the end. Empty strips are left out.
 */
export function insertStrips(
  cards: readonly ArrangedCard[],
  strips: { nearYou: FeedStrip | null; quickPicks: FeedStrip | null },
): FeedEntry[] {
  const plan: Array<{ afterRow: number; strip: FeedStrip }> = [];
  if (strips.nearYou && strips.nearYou.cards.length > 0) {
    plan.push({ afterRow: STRIP_RULES.nearYouAfterRow, strip: strips.nearYou });
  }
  if (strips.quickPicks && strips.quickPicks.cards.length > 0) {
    plan.push({ afterRow: STRIP_RULES.quickPicksAfterRow, strip: strips.quickPicks });
  }
  plan.sort((a, b) => a.afterRow - b.afterRow);

  const out: FeedEntry[] = [];
  let rows = 0;
  let pendingSmall = false;
  let next = 0;
  for (const card of cards) {
    out.push({ kind: 'card', card });
    if (card.layout === 'large') {
      rows++;
      pendingSmall = false;
    } else if (pendingSmall) {
      rows++;
      pendingSmall = false;
    } else {
      pendingSmall = true;
    }
    while (next < plan.length && !pendingSmall && rows >= plan[next].afterRow) {
      out.push({ kind: 'strip', strip: plan[next].strip });
      next++;
    }
  }
  while (next < plan.length) {
    out.push({ kind: 'strip', strip: plan[next].strip });
    next++;
  }
  return out;
}
