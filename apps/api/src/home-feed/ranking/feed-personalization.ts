import {
  INTEREST_HALF_LIFE_DAYS,
  MAX_PERSONAL_MULTIPLIER,
  PERSONALIZATION_WEIGHTS,
  PRICE_BAND_BOUNDS,
  PROXIMITY_MULTIPLIERS,
} from './feed-ranking.config';

/**
 * Personal score at request time (plan 4.2). Pure functions: the service loads
 * the rows, these decide the numbers.
 */

/** The ranking columns of one feed_items row, without the card. */
export interface RankCandidate {
  /** `ENTITYTYPE:entityId`, the key the session and the app use. */
  key: string;
  entityType: string;
  entityId: string;
  sellerId: string;
  section: string;
  subKey: string | null;
  modelKey: string | null;
  governorateId: number | null;
  wilayaId: number | null;
  latitude: number | null;
  longitude: number | null;
  /** OMR, null when the listing shows no price. */
  price: number | null;
  imageCount: number;
  publishedAt: Date;
  qualityScore: number;
  baseScore: number;
  /**
   * G28: only a seller with a confirmed phone or an account older than 24 hours
   * can take the slot kept for new listings, since listings go live without review.
   */
  freshSlotEligible: boolean;
}

export interface ScoredCandidate extends RankCandidate {
  finalScore: number;
}

/** One user_interests row as read from the database. */
export interface InterestRow {
  dimension: string;
  key: string;
  weight: number;
  updatedAt: Date;
}

/** Interest dimensions written by the event pipeline (phase 3). */
export const INTEREST_DIMENSIONS = {
  section: 'section',
  brand: 'brand',
  model: 'model',
  serviceType: 'service_type',
  priceBand: 'price_band',
  governorate: 'governorate',
} as const;

/**
 * Interests scaled to 0..1 inside each dimension, after time decay. The
 * strongest interest in a dimension is 1, so a heavy user and a light user get
 * the same reach.
 */
export interface InterestProfile {
  section: Map<string, number>;
  /** Brand, service type or part type: the same keys as feed_items.subKey. */
  sub: Map<string, number>;
  priceBand: Map<string, number>;
  /** Sections ordered by interest, strongest first. */
  topSections: string[];
}

export const EMPTY_PROFILE: InterestProfile = {
  section: new Map(),
  sub: new Map(),
  priceBand: new Map(),
  topSections: [],
};

export function decayedWeight(weight: number, updatedAt: Date, now: Date): number {
  const ageDays = Math.max(0, (now.getTime() - updatedAt.getTime()) / 86_400_000);
  return weight * Math.pow(0.5, ageDays / INTEREST_HALF_LIFE_DAYS);
}

function normalise(raw: Map<string, number>): Map<string, number> {
  let max = 0;
  for (const v of raw.values()) if (v > max) max = v;
  const out = new Map<string, number>();
  if (max <= 0) return out;
  for (const [k, v] of raw) if (v > 0) out.set(k, v / max);
  return out;
}

function add(map: Map<string, number>, key: string, value: number): void {
  map.set(key, (map.get(key) ?? 0) + value);
}

/**
 * Builds the profile from raw rows. Negative weights (later: "not interested")
 * count against a key; a key that ends at zero or below is dropped. Brand,
 * service type and model all feed the `sub` map, because subKey holds the
 * brand for vehicles and the type for services and parts.
 */
export function buildInterestProfile(rows: readonly InterestRow[], now: Date): InterestProfile {
  const section = new Map<string, number>();
  const sub = new Map<string, number>();
  const priceBand = new Map<string, number>();
  for (const row of rows) {
    if (!row.key) continue;
    const w = decayedWeight(row.weight, row.updatedAt, now);
    switch (row.dimension) {
      case INTEREST_DIMENSIONS.section:
        add(section, row.key, w);
        break;
      case INTEREST_DIMENSIONS.brand:
      case INTEREST_DIMENSIONS.serviceType:
        add(sub, row.key, w);
        break;
      case INTEREST_DIMENSIONS.priceBand:
        add(priceBand, row.key, w);
        break;
      default:
        // model and governorate are kept for later; location comes from the request.
        break;
    }
  }
  const sectionN = normalise(section);
  const topSections = [...sectionN.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([k]) => k);
  return { section: sectionN, sub: normalise(sub), priceBand: normalise(priceBand), topSections };
}

export function isProfileEmpty(profile: InterestProfile): boolean {
  return profile.section.size === 0 && profile.sub.size === 0 && profile.priceBand.size === 0;
}

/** `<section>:<lower bound>`, or null when there is no price. */
export function priceBandKey(section: string, price: number | null): string | null {
  if (price === null || !Number.isFinite(price) || price <= 0) return null;
  let lower: number = PRICE_BAND_BOUNDS[0];
  for (const bound of PRICE_BAND_BOUNDS) if (price >= bound) lower = bound;
  return `${section}:${lower}`;
}

/** Where the viewer is, as the request resolved it (manual wilaya, GPS, profile, or none). */
export interface ViewerLocation {
  governorateId: number | null;
  wilayaId: number | null;
}

export function proximityMultiplier(candidate: RankCandidate, viewer: ViewerLocation): number {
  if (viewer.wilayaId !== null && candidate.wilayaId === viewer.wilayaId) {
    return PROXIMITY_MULTIPLIERS.sameWilaya;
  }
  if (viewer.governorateId !== null && candidate.governorateId === viewer.governorateId) {
    return PROXIMITY_MULTIPLIERS.sameGovernorate;
  }
  return 1;
}

/** The multiplier on base, before the cap. */
export function personalMultiplier(
  candidate: RankCandidate,
  profile: InterestProfile,
  viewer: ViewerLocation,
): number {
  const band = priceBandKey(candidate.section, candidate.price);
  const interest =
    1 +
    PERSONALIZATION_WEIGHTS.section * (profile.section.get(candidate.section) ?? 0) +
    PERSONALIZATION_WEIGHTS.sub * (candidate.subKey ? (profile.sub.get(candidate.subKey) ?? 0) : 0) +
    PERSONALIZATION_WEIGHTS.priceBand * (band ? (profile.priceBand.get(band) ?? 0) : 0);
  return Math.min(MAX_PERSONAL_MULTIPLIER, interest * proximityMultiplier(candidate, viewer));
}

export function finalScore(
  candidate: RankCandidate,
  profile: InterestProfile,
  viewer: ViewerLocation,
): number {
  return candidate.baseScore * personalMultiplier(candidate, profile, viewer);
}

/**
 * Scores and sorts candidates, strongest first. Ties go to the newer listing,
 * then to the key, so the same input always gives the same order.
 */
export function scoreCandidates(
  candidates: readonly RankCandidate[],
  profile: InterestProfile,
  viewer: ViewerLocation,
): ScoredCandidate[] {
  return candidates
    .map((c) => ({ ...c, finalScore: finalScore(c, profile, viewer) }))
    .sort(
      (a, b) =>
        b.finalScore - a.finalScore ||
        b.publishedAt.getTime() - a.publishedAt.getTime() ||
        a.key.localeCompare(b.key),
    );
}

/** Joins the candidate pools, keeping the first copy of each key (plan 4.4). */
export function mergeCandidatePools(pools: ReadonlyArray<readonly RankCandidate[]>): RankCandidate[] {
  const seen = new Set<string>();
  const out: RankCandidate[] = [];
  for (const pool of pools) {
    for (const c of pool) {
      if (seen.has(c.key)) continue;
      seen.add(c.key);
      out.push(c);
    }
  }
  return out;
}

/** Great-circle distance in km, used by the "near you" strip. */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}
