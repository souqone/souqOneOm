import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { buildFeedVisibleWhere } from '../feed-visibility';
import { FEED_ENTITY_CONFIG, FeedEntityType, isFeedEntityType } from '../home-feed.constants';
import { RankCandidate } from '../ranking/feed-personalization';
import { MODULE_RULES, SLOT_RULES } from '../ranking/feed-ranking.config';
import { GeoPoint } from '../ranking/feed-slots';
import { FeedScope, visibleInScope } from './feed-scope';

/**
 * Database reads for the smart home (plan 4.4, P1, P2, G11, G12, G28).
 *
 * Ranking reads only the small columns of feed_items from its indexes, with
 * no joins (P1). The card itself (cardPayload) is read for the cards on the
 * page only. Pools that are the same for everyone are cached in Redis for 5
 * minutes per section and governorate (P2); anything per viewer (blocks,
 * favourites, own listings) is applied after that shared cache (G11).
 */

export const CANDIDATE_CACHE_TTL_SECONDS = 5 * 60;
/** The number changes with what the pools hold, so servers of two versions never read each other's. */
const CACHE_PREFIX = 'home:feed:pool:2';
/** Viewers in one cell of this many degrees share the services read around them. */
const NEARBY_CELL_DEGREES = 0.1;
const KM_PER_DEGREE = 111;
/** Degrees of longitude shrink to nothing at the poles; the box stops widening before that. */
const MIN_LONGITUDE_SHRINK = 0.2;

const CANDIDATE_SELECT = {
  entityType: true,
  entityId: true,
  sellerId: true,
  section: true,
  subKey: true,
  modelKey: true,
  governorateId: true,
  wilayaId: true,
  latitude: true,
  longitude: true,
  price: true,
  imageCount: true,
  publishedAt: true,
  qualityScore: true,
  baseScore: true,
} satisfies Prisma.FeedItemSelect;

type CandidateRow = Prisma.FeedItemGetPayload<{ select: typeof CANDIDATE_SELECT }>;

/** Cached shape: dates as ISO strings, price as a number. */
type CachedCandidate = Omit<RankCandidate, 'publishedAt' | 'freshSlotEligible'> & { publishedAt: string };

export interface EntityRef {
  entityType: FeedEntityType;
  entityId: string;
}

export function refKey(ref: EntityRef): string {
  return `${ref.entityType}:${ref.entityId}`;
}

export function parseRefKey(key: string): EntityRef | null {
  const at = key.indexOf(':');
  if (at <= 0) return null;
  const entityType = key.slice(0, at);
  const entityId = key.slice(at + 1);
  if (!isFeedEntityType(entityType) || !entityId) return null;
  return { entityType, entityId };
}

function toCandidate(row: CandidateRow): CachedCandidate {
  return {
    key: `${row.entityType}:${row.entityId}`,
    entityType: row.entityType,
    entityId: row.entityId,
    sellerId: row.sellerId,
    section: row.section,
    subKey: row.subKey,
    modelKey: row.modelKey,
    governorateId: row.governorateId,
    wilayaId: row.wilayaId,
    latitude: row.latitude,
    longitude: row.longitude,
    price: row.price === null ? null : Number(row.price),
    imageCount: row.imageCount,
    publishedAt: row.publishedAt.toISOString(),
    qualityScore: row.qualityScore,
    baseScore: row.baseScore,
  };
}

function fromCached(c: CachedCandidate): RankCandidate {
  // freshSlotEligible is filled per request from the seller check (G28).
  return { ...c, publishedAt: new Date(c.publishedAt), freshSlotEligible: false };
}

@Injectable()
export class FeedCandidatesRepository {
  private readonly logger = new Logger(FeedCandidatesRepository.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  private async cached(cacheKey: string, load: () => Promise<CachedCandidate[]>): Promise<RankCandidate[]> {
    const hit = await this.redis.get<CachedCandidate[]>(cacheKey);
    if (Array.isArray(hit)) return hit.map(fromCached);
    const rows = await load();
    await this.redis.set(cacheKey, rows, CANDIDATE_CACHE_TTL_SECONDS);
    return rows.map(fromCached);
  }

  /** Top visible listings by base score, optionally in one governorate. */
  topByScore(scope: FeedScope, governorateId: number | null, take: number): Promise<RankCandidate[]> {
    const key = `${CACHE_PREFIX}:top:${scope}:${governorateId ?? 'any'}:${take}`;
    return this.cached(key, async () => {
      const rows = await this.prisma.feedItem.findMany({
        where: { ...visibleInScope(scope), ...(governorateId !== null ? { governorateId } : {}) },
        orderBy: [{ baseScore: 'desc' }, { entityType: 'asc' }, { entityId: 'asc' }],
        take,
        select: CANDIDATE_SELECT,
      });
      return rows.map(toCandidate);
    });
  }

  /** Visible listings published in the last 24 hours, newest first (fresh slot pool). */
  newest(scope: FeedScope, now: Date, take: number): Promise<RankCandidate[]> {
    const key = `${CACHE_PREFIX}:new:${scope}:${take}`;
    const since = new Date(now.getTime() - SLOT_RULES.freshMaxAgeHours * 3_600_000);
    return this.cached(key, async () => {
      const rows = await this.prisma.feedItem.findMany({
        where: { ...visibleInScope(scope), publishedAt: { gte: since } },
        orderBy: [{ publishedAt: 'desc' }, { entityId: 'asc' }],
        take,
        select: CANDIDATE_SELECT,
      });
      return rows.map(toCandidate);
    });
  }

  /**
   * Visible services in a box that holds everything within the "near you" radius of any viewer in
   * this one's cell, because the cell shares the read. The caller measures the real distance.
   */
  servicesAround(point: GeoPoint): Promise<RankCandidate[]> {
    const latCell = Math.round(point.latitude / NEARBY_CELL_DEGREES);
    const lngCell = Math.round(point.longitude / NEARBY_CELL_DEGREES);
    return this.cached(`${CACHE_PREFIX}:near:${latCell}:${lngCell}`, async () => {
      const latitude = latCell * NEARBY_CELL_DEGREES;
      const longitude = lngCell * NEARBY_CELL_DEGREES;
      const latReach = MODULE_RULES.nearbyRadiusKm / KM_PER_DEGREE + NEARBY_CELL_DEGREES;
      const lngReach = latReach / Math.max(MIN_LONGITUDE_SHRINK, Math.cos((latitude * Math.PI) / 180));
      const rows = await this.prisma.feedItem.findMany({
        where: {
          ...visibleInScope('services'),
          latitude: { gte: latitude - latReach, lte: latitude + latReach },
          longitude: { gte: longitude - lngReach, lte: longitude + lngReach },
        },
        orderBy: [{ baseScore: 'desc' }, { entityId: 'asc' }],
        take: MODULE_RULES.nearbyPool,
        select: CANDIDATE_SELECT,
      });
      return rows.map(toCandidate);
    });
  }

  /**
   * "Quick picks" pool (plan 4.5): listings with the most favourites and
   * chats in the last 7 days, most first, then by base score.
   */
  quickPicks(scope: FeedScope, now: Date, take: number): Promise<RankCandidate[]> {
    const key = `${CACHE_PREFIX}:quick:${scope}:${take}`;
    const since = new Date(now.getTime() - MODULE_RULES.quickPicksWindowDays * 86_400_000);
    return this.cached(key, async () => {
      const top = await this.prisma.listingDailyStat.groupBy({
        by: ['entityType', 'entityId'],
        where: { day: { gte: since } },
        _sum: { favorites: true, chats: true },
        orderBy: [{ _sum: { favorites: 'desc' } }, { _sum: { chats: 'desc' } }],
        take: take * 3,
      });
      const ranked = top
        .map((r) => ({
          entityType: r.entityType,
          entityId: r.entityId,
          weight: (r._sum.favorites ?? 0) + (r._sum.chats ?? 0),
        }))
        .filter((r) => r.weight > 0 && isFeedEntityType(r.entityType));
      if (ranked.length === 0) return [];
      const rows = await this.prisma.feedItem.findMany({
        where: {
          ...visibleInScope(scope),
          OR: ranked.map((r) => ({ entityType: r.entityType, entityId: r.entityId })),
        },
        select: CANDIDATE_SELECT,
      });
      const byKey = new Map(rows.map((r) => [`${r.entityType}:${r.entityId}`, r]));
      return ranked
        .map((r) => byKey.get(`${r.entityType}:${r.entityId}`))
        .filter((r): r is CandidateRow => r !== undefined)
        .sort((a, b) => {
          const wa = ranked.find((x) => x.entityType === a.entityType && x.entityId === a.entityId)?.weight ?? 0;
          const wb = ranked.find((x) => x.entityType === b.entityType && x.entityId === b.entityId)?.weight ?? 0;
          return wb - wa || b.baseScore - a.baseScore;
        })
        .slice(0, take)
        .map(toCandidate);
    });
  }

  /**
   * Global order without a session, for when Redis is down (plan 4.6): base
   * score descending, then key, read from after the given position. Nothing here is shared, so the
   * sellers hidden from the viewer are left out by the read itself: a page is never short of them.
   */
  async globalAfter(
    scope: FeedScope,
    after: { score: number; key: string } | null,
    take: number,
    hiddenSellers: ReadonlySet<string>,
  ): Promise<RankCandidate[]> {
    let position: Prisma.FeedItemWhereInput = {};
    if (after) {
      const ref = parseRefKey(after.key);
      if (ref) {
        position = {
          OR: [
            { baseScore: { lt: after.score } },
            { baseScore: after.score, entityType: { gt: ref.entityType } },
            { baseScore: after.score, entityType: ref.entityType, entityId: { gt: ref.entityId } },
          ],
        };
      }
    }
    const rows = await this.prisma.feedItem.findMany({
      where: {
        ...visibleInScope(scope),
        sellerId: { notIn: [...hiddenSellers] },
        ...position,
      },
      orderBy: [{ baseScore: 'desc' }, { entityType: 'asc' }, { entityId: 'asc' }],
      take,
      select: CANDIDATE_SELECT,
    });
    return rows.map((r) => fromCached(toCandidate(r)));
  }

  /**
   * G28: sellers who may take the slot kept for new listings: a confirmed
   * phone, or an account older than 24 hours.
   */
  async trustedNewSellers(sellerIds: string[], now: Date): Promise<Set<string>> {
    const ids = [...new Set(sellerIds)];
    if (ids.length === 0) return new Set();
    const dayAgo = new Date(now.getTime() - 86_400_000);
    const rows = await this.prisma.user.findMany({
      where: { id: { in: ids }, OR: [{ phoneVerifiedAt: { not: null } }, { createdAt: { lte: dayAgo } }] },
      select: { id: true },
    });
    return new Set(rows.map((r) => r.id));
  }

  /** Stored cards for the page, by ref key. Missing rows are left out. */
  async cards(refs: EntityRef[]): Promise<Map<string, { sellerId: string; card: Record<string, unknown> }>> {
    if (refs.length === 0) return new Map();
    const rows = await this.prisma.feedItem.findMany({
      where: { OR: refs.map((r) => ({ entityType: r.entityType, entityId: r.entityId })) },
      select: { entityType: true, entityId: true, sellerId: true, cardPayload: true },
    });
    return new Map(
      rows.map((r) => [
        `${r.entityType}:${r.entityId}`,
        { sellerId: r.sellerId, card: (r.cardPayload ?? {}) as Record<string, unknown> },
      ]),
    );
  }

  /**
   * G12: which of these listings the section lists would show right now,
   * read from the listing tables themselves (active, not hidden by the owner
   * or by moderation, not deleted, owner account active). The feed copy can
   * lag a few seconds behind a change, so the page never trusts it alone.
   */
  async visibleNow(refs: EntityRef[]): Promise<Set<string>> {
    const byType = new Map<FeedEntityType, string[]>();
    for (const r of refs) byType.set(r.entityType, [...(byType.get(r.entityType) ?? []), r.entityId]);
    const visible = new Set<string>();
    await Promise.all(
      [...byType.entries()].map(async ([entityType, ids]) => {
        const config = FEED_ENTITY_CONFIG[entityType];
        const delegate = this.prisma[config.delegate] as unknown as {
          findMany(args: unknown): Promise<Array<{ id: string }>>;
        };
        const rows = await delegate.findMany({
          where: { id: { in: ids }, ...buildFeedVisibleWhere(entityType) },
          select: { id: true },
        });
        for (const row of rows) visible.add(`${entityType}:${row.id}`);
      }),
    );
    return visible;
  }

  /** Ref keys among these that the viewer has in favourites. */
  async favorites(userId: string, refs: EntityRef[]): Promise<Set<string>> {
    if (refs.length === 0) return new Set();
    const rows = await this.prisma.favorite.findMany({
      where: { userId, OR: refs.map((r) => ({ entityType: r.entityType, entityId: r.entityId })) },
      select: { entityType: true, entityId: true },
    });
    return new Set(rows.map((r) => `${r.entityType}:${r.entityId}`));
  }

  /** Drops the shared pools, for tests and for a manual refresh. */
  async clearCache(): Promise<void> {
    try {
      await this.redis.delPattern(`${CACHE_PREFIX}:*`);
    } catch (err) {
      this.logger.warn(`feed pool cache clear failed: ${(err as Error).message}`);
    }
  }
}
