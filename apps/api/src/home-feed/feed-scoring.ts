import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { FEED_ENTITY_CONFIG, FeedEntityType } from './home-feed.constants';

/**
 * Home feed scoring (plan section 4.1). Pure functions, no database, so the
 * projection worker and the score cron give the same answer for the same row.
 *
 * base = 0.40 freshness + 0.25 quality + 0.15 trust + 0.20 popularity,
 * then multiplied by every active penalty.
 */
export const SCORE_WEIGHTS = {
  freshness: 0.4,
  quality: 0.25,
  trust: 0.15,
  popularity: 0.2,
} as const;

/** Quality parts (sum = 1). */
export const QUALITY_WEIGHTS = {
  images: 0.35,
  price: 0.15,
  description: 0.15,
  specs: 0.2,
  location: 0.15,
} as const;

/** Images count fully at this number. */
export const QUALITY_FULL_IMAGES = 6;
/** Description counts when it has at least this many characters. */
export const QUALITY_MIN_DESCRIPTION = 80;

/** Trust for a seller with no history yet (plan: new sellers start at 0.5). */
export const DEFAULT_TRUST = 0.5;

export const PENALTY_MULTIPLIERS = {
  OPEN_REPORT: 0.5,
  NO_REPLY: 0.8,
  STALE: 0.6,
} as const;
export type PenaltyFlag = keyof typeof PENALTY_MULTIPLIERS;

const PRICE_FIELDS = [
  'price',
  'dailyPrice',
  'monthlyPrice',
  'priceFrom',
  'dailyRate',
  'hourlyRate',
  'budgetMin',
] as const;

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (Prisma.Decimal.isDecimal(value)) return (value as Prisma.Decimal).toNumber();
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/** First positive price on the row, in OMR; null when the listing shows no price. */
export function feedPrice(row: Record<string, unknown>): number | null {
  for (const field of PRICE_FIELDS) {
    const n = toNumber(row[field]);
    if (n !== null && n > 0) return n;
  }
  return null;
}

function isFilled(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

/** Real image count: `_count.images` from the list include, else the images array; operators use the profile photo. */
export function feedImageCount(row: Record<string, unknown>): number {
  const count = (row._count as Record<string, unknown> | undefined)?.images;
  if (typeof count === 'number') return count;
  if (Array.isArray(row.images)) return row.images.length;
  return isFilled(row.profileImageUrl) ? 1 : 0;
}

export function qualityScore(entityType: FeedEntityType, row: Record<string, unknown>): number {
  const config = FEED_ENTITY_CONFIG[entityType];
  const images = Math.min(feedImageCount(row), QUALITY_FULL_IMAGES) / QUALITY_FULL_IMAGES;
  const price = feedPrice(row) !== null ? 1 : 0;
  const description =
    typeof row.description === 'string' && row.description.trim().length >= QUALITY_MIN_DESCRIPTION
      ? 1
      : 0;
  const filled = config.specFields.filter((f) => isFilled(row[f])).length;
  const specs = config.specFields.length ? filled / config.specFields.length : 1;
  const location = row.governorateId != null || row.wilayaId != null ? 1 : 0;
  const score =
    QUALITY_WEIGHTS.images * images +
    QUALITY_WEIGHTS.price * price +
    QUALITY_WEIGHTS.description * description +
    QUALITY_WEIGHTS.specs * specs +
    QUALITY_WEIGHTS.location * location;
  return round4(score);
}

/** 1 when just published, 0.5 after one half-life of the section, and so on. */
export function freshnessScore(
  entityType: FeedEntityType,
  publishedAt: Date,
  now: Date = new Date(),
): number {
  const halfLife = FEED_ENTITY_CONFIG[entityType].freshnessHalfLifeHours;
  const ageHours = Math.max(0, (now.getTime() - publishedAt.getTime()) / 3_600_000);
  return round4(Math.pow(0.5, ageHours / halfLife));
}

export function penaltyMultiplier(flags: readonly string[]): number {
  let m = 1;
  for (const flag of flags) {
    const value = PENALTY_MULTIPLIERS[flag as keyof typeof PENALTY_MULTIPLIERS];
    if (value) m *= value;
  }
  return m;
}

export interface BaseScoreInput {
  freshness: number;
  quality: number;
  trust: number;
  popularity: number;
  penaltyFlags: readonly string[];
}

export function baseScore(input: BaseScoreInput): number {
  const clamp = (n: number) => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));
  const raw =
    SCORE_WEIGHTS.freshness * clamp(input.freshness) +
    SCORE_WEIGHTS.quality * clamp(input.quality) +
    SCORE_WEIGHTS.trust * clamp(input.trust) +
    SCORE_WEIGHTS.popularity * clamp(input.popularity);
  return round4(raw * penaltyMultiplier(input.penaltyFlags));
}

/**
 * Same seller + same title (case and spaces ignored) + same price → same key. It finds ads that may
 * be one ad posted twice; whether they are is for feed-duplicates.ts to say.
 */
export function dedupeKey(sellerId: string, title: unknown, price: number | null): string {
  const normalizedTitle =
    typeof title === 'string' ? title.trim().toLowerCase().replace(/\s+/g, ' ') : '';
  return createHash('sha1')
    .update(`${sellerId}|${normalizedTitle}|${price ?? ''}`)
    .digest('hex');
}

/** Trust parts (sum = 1), plan section 4.1. */
export const TRUST_WEIGHTS = {
  verified: 0.4,
  phone: 0.2,
  rating: 0.2,
  reply: 0.2,
} as const;
/** Bayesian rating: a seller's average is pulled toward this prior until they have reviews. */
export const RATING_PRIOR_MEAN = 3.5;
export const RATING_PRIOR_WEIGHT = 5;
/** Below this many conversations the reply part is neutral (0.5). */
export const REPLY_MIN_CONVERSATIONS = 3;
/** First reply in this many minutes counts as half speed. */
export const REPLY_HALF_SPEED_MINUTES = 120;

export interface SellerTrustInput {
  isVerified: boolean;
  phoneVerified: boolean;
  averageRating: number | null;
  reviewCount: number;
  conversationsCount: number;
  replyRate: number | null;
  medianReplyMinutes: number | null;
}

/** 0..1, neutral 0.5 when the seller has too few conversations. */
export function replyScore(
  input: Pick<SellerTrustInput, 'conversationsCount' | 'replyRate' | 'medianReplyMinutes'>,
): number {
  if (input.conversationsCount < REPLY_MIN_CONVERSATIONS || input.replyRate === null) return 0.5;
  const rate = clamp01(input.replyRate);
  const speed =
    input.medianReplyMinutes === null
      ? 0
      : REPLY_HALF_SPEED_MINUTES /
        (REPLY_HALF_SPEED_MINUTES + Math.max(0, input.medianReplyMinutes));
  return round4(0.5 * rate + 0.5 * speed);
}

/** Rating mapped from 1..5 to 0..1 after the Bayesian pull, so one 5-star review can't jump to the top. */
export function ratingScore(averageRating: number | null, reviewCount: number): number {
  const n = Math.max(0, reviewCount);
  const avg = n > 0 && averageRating !== null ? averageRating : RATING_PRIOR_MEAN;
  const bayes = (RATING_PRIOR_WEIGHT * RATING_PRIOR_MEAN + avg * n) / (RATING_PRIOR_WEIGHT + n);
  return round4(clamp01((bayes - 1) / 4));
}

/**
 * Seller trust (G23: recomputed by the score job, since reviews and
 * verification send no event). A seller with no reviews and fewer than
 * REPLY_MIN_CONVERSATIONS conversations is new and never starts below DEFAULT_TRUST.
 */
export function sellerTrustScore(input: SellerTrustInput): number {
  const score =
    TRUST_WEIGHTS.verified * (input.isVerified ? 1 : 0) +
    TRUST_WEIGHTS.phone * (input.phoneVerified ? 1 : 0) +
    TRUST_WEIGHTS.rating * ratingScore(input.averageRating, input.reviewCount) +
    TRUST_WEIGHTS.reply * replyScore(input);
  const isNew = input.reviewCount === 0 && input.conversationsCount < REPLY_MIN_CONVERSATIONS;
  return round4(isNew ? Math.max(score, DEFAULT_TRUST) : score);
}

/** Smoothing so a new listing isn't judged on its first few views. */
export const POPULARITY_PRIOR_ACTIONS = 1;
export const POPULARITY_PRIOR_EXPOSURE = 20;
/** Engagement rate that maps to popularity 0.5. */
export const POPULARITY_HALF_RATE = 0.1;

export interface PopularityInput {
  favorites: number;
  chats: number;
  /** Detail opens from daily stats; 0 while the app sends no events. */
  detailOpens: number;
  /** Home impressions from daily stats; when 0, views stand in for exposure. */
  impressions: number;
  /** All-time view counter on the listing row. */
  viewCount: number;
}

/**
 * (favorites + 3 chats + 0.1 opens) / exposure, smoothed by a prior and
 * mapped to 0..1. Until home impressions are recorded, the listing's view
 * count is the exposure and opens are left out (a view is an open).
 */
export function popularityScore(input: PopularityInput): number {
  const useImpressions = input.impressions > 0;
  const actions =
    Math.max(0, input.favorites) +
    3 * Math.max(0, input.chats) +
    (useImpressions ? 0.1 * Math.max(0, input.detailOpens) : 0);
  const exposure = useImpressions ? input.impressions : Math.max(0, input.viewCount);
  const rate = (actions + POPULARITY_PRIOR_ACTIONS) / (exposure + POPULARITY_PRIOR_EXPOSURE);
  return round4(rate / (rate + POPULARITY_HALF_RATE));
}

/** Listing older than this with no favorite or chat in the window gets STALE. */
export const STALE_AFTER_DAYS = 60;
/** Seller with a buyer message left unanswered this long gets NO_REPLY. */
export const NO_REPLY_AFTER_HOURS = 72;

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}
