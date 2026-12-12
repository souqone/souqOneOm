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
export type PenaltyFlag = keyof typeof PENALTY_MULTIPLIERS | 'DUPLICATE';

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
 * Same seller + same title (case and spaces ignored) + same price → same key,
 * so the page builder can keep near-duplicates apart.
 */
export function dedupeKey(sellerId: string, title: unknown, price: number | null): string {
  const normalizedTitle =
    typeof title === 'string' ? title.trim().toLowerCase().replace(/\s+/g, ' ') : '';
  return createHash('sha1')
    .update(`${sellerId}|${normalizedTitle}|${price ?? ''}`)
    .digest('hex');
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}
