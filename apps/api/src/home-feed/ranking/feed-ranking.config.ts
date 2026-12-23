/**
 * Home feed ranking settings (plan sections 4.2 to 4.5, decision D11: weights
 * live in one file in the code for now).
 *
 * Change FEED_WEIGHTS_VERSION whenever a number here changes: every home feed
 * request logs it (G29), so the numbers before and after a change can be told
 * apart.
 */
export const FEED_WEIGHTS_VERSION = '2026-12-23.1';

/** final = base x (1 + section + sub + price band) x proximity, capped (plan 4.2). */
export const PERSONALIZATION_WEIGHTS = {
  section: 0.6,
  sub: 0.3,
  priceBand: 0.2,
} as const;

/** Same wilaya x1.15, else same governorate x1.08 (plan 4.2). */
export const PROXIMITY_MULTIPLIERS = {
  sameWilaya: 1.15,
  sameGovernorate: 1.08,
} as const;

/** Personalization and proximity together never more than double a score. */
export const MAX_PERSONAL_MULTIPLIER = 2;

/** Interest weights lose half their value every 14 days, worked out on read. */
export const INTEREST_HALF_LIFE_DAYS = 14;

/** Candidate pools per request (plan 4.4). */
export const CANDIDATE_POOLS = {
  topGlobal: 600,
  topGovernorate: 200,
  topPerFavoriteSection: 200,
  favoriteSections: 2,
  newest: 100,
  newestWindowHours: 24,
} as const;

/** Slot rules (plan 4.4, decision D7, G28). */
export const SLOT_RULES = {
  /** No more than this many cards in a row from one section. */
  maxSameSectionRun: 2,
  /** The same seller appears at most once in any window of this many cards. */
  sellerWindow: 6,
  /** One card in every this many is a listing younger than freshMaxAgeHours. */
  freshEvery: 10,
  freshMaxAgeHours: 24,
  /** A large card every this many cards: positions 0, 5, 10 and so on. */
  largeEvery: 5,
  largeMinImages: 3,
  largeMinQuality: 0.6,
} as const;

/** The parts of the home above the list (plan 4.5, contract section 4). */
export const MODULE_RULES = {
  /** Most cards in one module. */
  size: 10,
  // Contract section 12: 25 km to start, to be tuned from real numbers.
  nearbyRadiusKm: 25,
  /** Services read around the viewer before the nearest are picked. */
  nearbyPool: 200,
  quickPicksPool: 30,
  quickPicksMaxPerSeller: 2,
  quickPicksWindowDays: 7,
  /** With too little engagement, quick picks are filled with the best ads younger than this. */
  quickPicksFillMaxAgeDays: 14,
  /** Best operators whose presence is counted. */
  operatorsPool: 100,
} as const;

/**
 * Price bands in OMR, the same for every section. A band key is
 * `<section>:<lower bound>`, so a 4,500 OMR car and a 4,500 OMR excavator do
 * not share an interest.
 */
export const PRICE_BAND_BOUNDS = [0, 50, 200, 1_000, 3_000, 8_000, 20_000] as const;
