import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { FeedSubject, FeedInterestsService } from '../api/feed-interests.service';
import { INTEREST_HALF_LIFE_DAYS } from '../ranking/feed-ranking.config';
import { INTEREST_DIMENSIONS, priceBandKey } from '../ranking/feed-personalization';

/** Plan 4.3: how much each action adds to an interest. */
export const INTEREST_WEIGHTS = {
  search: 3,
  filter_apply: 2,
  open_detail: 1,
  dwell: 2,
  favorite: 5,
  chat: 8,
} as const;

/** One key can't grow past this, so a burst can't hold the profile for weeks. */
export const INTEREST_MAX_WEIGHT = 200;
const MAX_KEY_LENGTH = 100;

/** Contract section 7: the only filter keys kept (section, brand, model, type, price, governorate, wilaya, condition). */
export const KNOWN_FILTER_KEYS = [
  'section',
  'make',
  'brand',
  'model',
  'type',
  'category',
  'minPrice',
  'maxPrice',
  'governorateId',
  'wilayaId',
  'condition',
] as const;

const VEHICLE_SECTIONS = new Set(['cars', 'buses']);

export interface InterestDelta {
  dimension: string;
  key: string;
  weight: number;
}

/** The feed_items columns an interest is built from. */
export interface ListingFacts {
  section: string;
  subKey: string | null;
  modelKey: string | null;
  price: number | null;
  governorateId: number | null;
}

function subDimension(section: string): string {
  // subKey is the brand for cars and buses, and the type for everything else.
  return VEHICLE_SECTIONS.has(section)
    ? INTEREST_DIMENSIONS.brand
    : INTEREST_DIMENSIONS.serviceType;
}

function cleanKey(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return null;
  const v = value.trim();
  return v && v.length <= MAX_KEY_LENGTH ? v : null;
}

/** Interests from one listing: its section, brand or type, model, price band and governorate. */
export function listingInterests(facts: ListingFacts, weight: number): InterestDelta[] {
  const out: InterestDelta[] = [
    { dimension: INTEREST_DIMENSIONS.section, key: facts.section, weight },
  ];
  const sub = cleanKey(facts.subKey);
  if (sub) out.push({ dimension: subDimension(facts.section), key: sub, weight });
  const model = cleanKey(facts.modelKey);
  if (model)
    out.push({ dimension: INTEREST_DIMENSIONS.model, key: `${facts.section}:${model}`, weight });
  const band = priceBandKey(facts.section, facts.price);
  if (band) out.push({ dimension: INTEREST_DIMENSIONS.priceBand, key: band, weight });
  if (facts.governorateId !== null) {
    out.push({
      dimension: INTEREST_DIMENSIONS.governorate,
      key: String(facts.governorateId),
      weight,
    });
  }
  return out;
}

/** G24: phone numbers and emails never reach the search history. */
export function cleanSearchQuery(query: string | undefined | null): string | null {
  if (!query) return null;
  const cleaned = query
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, ' ')
    // 7 or more digits, Western or Arabic-Indic, with spaces, dashes, dots or a leading +.
    .replace(/\+?[\d٠-٩۰-۹](?:[\s\-.()]*[\d٠-٩۰-۹]){6,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return cleaned || null;
}

/** Contract section 7: unknown filter keys are dropped; values must be short text or numbers. */
export function cleanFilters(filters: unknown): Record<string, string | number> | null {
  if (!filters || typeof filters !== 'object' || Array.isArray(filters)) return null;
  const out: Record<string, string | number> = {};
  for (const key of KNOWN_FILTER_KEYS) {
    const value = (filters as Record<string, unknown>)[key];
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
    else if (typeof value === 'string' && value.length <= MAX_KEY_LENGTH) {
      const v = cleanSearchQuery(value);
      if (v && v.length <= MAX_KEY_LENGTH) out[key] = v;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** Interests from a filter: the section, brand, type, model, price band and governorate picked. */
export function filterInterests(
  section: string,
  filters: Record<string, string | number> | null,
  weight: number,
): InterestDelta[] {
  const out: InterestDelta[] = [{ dimension: INTEREST_DIMENSIONS.section, key: section, weight }];
  if (!filters) return out;
  const brand = cleanKey(filters.make ?? filters.brand);
  if (brand) out.push({ dimension: subDimension(section), key: brand, weight });
  const type = cleanKey(filters.type ?? filters.category);
  if (type && !brand) out.push({ dimension: INTEREST_DIMENSIONS.serviceType, key: type, weight });
  const model = cleanKey(filters.model);
  if (model) out.push({ dimension: INTEREST_DIMENSIONS.model, key: `${section}:${model}`, weight });
  const min = typeof filters.minPrice === 'number' ? filters.minPrice : null;
  const max = typeof filters.maxPrice === 'number' ? filters.maxPrice : null;
  const price = min !== null && max !== null ? (min + max) / 2 : (max ?? min);
  const band = priceBandKey(section, price);
  if (band) out.push({ dimension: INTEREST_DIMENSIONS.priceBand, key: band, weight });
  const gov = cleanKey(filters.governorateId);
  if (gov) out.push({ dimension: INTEREST_DIMENSIONS.governorate, key: gov, weight });
  return out;
}

/** Adds up deltas on the same key, since one upsert can't touch a row twice. */
export function mergeDeltas(deltas: readonly InterestDelta[]): InterestDelta[] {
  const map = new Map<string, InterestDelta>();
  for (const d of deltas) {
    if (!d.key || d.weight === 0) continue;
    const k = `${d.dimension}\u0000${d.key}`;
    const prev = map.get(k);
    map.set(k, { ...d, weight: (prev?.weight ?? 0) + d.weight });
  }
  return [...map.values()];
}

export interface SearchRecord {
  section: string | null;
  query: string | null;
  filters: Record<string, string | number> | null;
  at: Date;
}

/**
 * Writes interests and search history for one viewer (plan 4.3). The weight
 * stored is the decayed old weight plus the new one, stamped now, so reading
 * it back with the 14-day half-life gives the right value. Nothing is written
 * when the viewer has personalization off (contract section 7).
 */
@Injectable()
export class FeedInterestsWriter {
  private readonly logger = new Logger(FeedInterestsWriter.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async isEnabled(subject: FeedSubject): Promise<boolean> {
    const setting = await this.prisma.feedPersonalizationSetting.findUnique({
      where: { subjectType_subjectId: { subjectType: subject.type, subjectId: subject.id } },
      select: { enabled: true },
    });
    return setting?.enabled ?? true;
  }

  /** Returns how many interest rows were written. Never throws. */
  async apply(
    subject: FeedSubject,
    deltas: readonly InterestDelta[],
    searches: readonly SearchRecord[],
    now: Date,
  ): Promise<number> {
    const merged = mergeDeltas(deltas);
    if (merged.length === 0 && searches.length === 0) return 0;
    try {
      if (!(await this.isEnabled(subject))) return 0;
      if (merged.length > 0) await this.upsert(subject, merged, now);
      if (searches.length > 0) {
        await this.prisma.userSearchEvent.createMany({
          data: searches.map((s) => ({
            subjectType: subject.type,
            subjectId: subject.id,
            section: s.section,
            query: s.query,
            filters: s.filters ?? Prisma.DbNull,
            createdAt: s.at,
          })),
        });
      }
      await this.redis.del(FeedInterestsService.cacheKey(subject));
      return merged.length;
    } catch (err) {
      this.logger.warn(`home interests write failed: ${(err as Error).message}`);
      return 0;
    }
  }

  private async upsert(
    subject: FeedSubject,
    deltas: readonly InterestDelta[],
    now: Date,
  ): Promise<void> {
    const halfLifeSeconds = INTEREST_HALF_LIFE_DAYS * 86_400;
    await this.prisma.$executeRaw`
      INSERT INTO "user_interests" ("id", "subjectType", "subjectId", "dimension", "key", "weight", "updatedAt")
      SELECT gen_random_uuid()::text, ${subject.type}::"FeedSubjectType", ${subject.id}, t.d, t.k,
             LEAST(${INTEREST_MAX_WEIGHT}::float8, GREATEST(${-INTEREST_MAX_WEIGHT}::float8, t.w)), ${now}
      FROM unnest(${deltas.map((d) => d.dimension)}::text[], ${deltas.map((d) => d.key)}::text[],
                  ${deltas.map((d) => d.weight)}::float8[]) AS t(d, k, w)
      ON CONFLICT ("subjectType", "subjectId", "dimension", "key") DO UPDATE SET
        "weight" = LEAST(${INTEREST_MAX_WEIGHT}::float8, GREATEST(${-INTEREST_MAX_WEIGHT}::float8,
          "user_interests"."weight" * power(0.5::float8,
            GREATEST(0, EXTRACT(EPOCH FROM (EXCLUDED."updatedAt" - "user_interests"."updatedAt")))::float8
              / ${halfLifeSeconds}::float8)
          + EXCLUDED."weight")),
        "updatedAt" = GREATEST(EXCLUDED."updatedAt", "user_interests"."updatedAt")`;
  }
}
