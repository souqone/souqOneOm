import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import {
  FEED_ENTITY_CONFIG,
  FeedEntityType,
  isFeedEntityType,
  isFeedProjectionEnabled,
} from './home-feed.constants';
import {
  NO_REPLY_AFTER_HOURS,
  PenaltyFlag,
  STALE_AFTER_DAYS,
  baseScore,
  freshnessScore,
  popularityScore,
  sellerTrustScore,
} from './feed-scoring';

export const FEED_SCORE_LOCK_KEY = 'lock:home-feed-score';
/** Shorter than the 15-minute schedule, so a crashed run never blocks the next one. */
export const FEED_SCORE_LOCK_TTL_SECONDS = 14 * 60;
/** Rows read and written per round trip (plan: one update per 500 listings). */
export const FEED_SCORE_BATCH_SIZE = 500;
/** Window for the daily stats used by popularity. */
export const POPULARITY_WINDOW_DAYS = 30;
/** Only conversations this recent can give NO_REPLY. */
export const NO_REPLY_LOOKBACK_DAYS = 30;

const DAY_MS = 86_400_000;

export interface FeedScoreRunResult {
  scored: number;
  duplicates: number;
  skippedDueToLock?: boolean;
  disabled?: boolean;
}

interface ScoreRow {
  id: string;
  entityType: string;
  entityId: string;
  sellerId: string;
  qualityScore: number;
  publishedAt: Date;
}

interface EntitySignals {
  viewCount: number;
  favorites: number;
  chats: number;
  recentFavorites: number;
  recentChats: number;
  openReports: number;
  impressions: number;
  detailOpens: number;
  statFavorites: number;
  statChats: number;
}

type ViewCountDelegate = {
  findMany(args: {
    where: { id: { in: string[] } };
    select: { id: true; viewCount: true };
  }): Promise<{ id: string; viewCount: number }[]>;
};

/**
 * Re-scores every visible feed row every 15 minutes (plan 3.2, G18, G23):
 * freshness decays, and trust, popularity and penalties come from tables
 * that send no outbox event (reviews, verification, favorites, chats,
 * reports, seller reply stats). The projection worker keeps the stored
 * trust/popularity/penalties; this job is what changes them.
 */
@Injectable()
export class FeedScoreService {
  private readonly logger = new Logger(FeedScoreService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Cron('*/15 * * * *', { name: 'home-feed-score' })
  async runScheduled(): Promise<FeedScoreRunResult | undefined> {
    if (!isFeedProjectionEnabled()) return { scored: 0, duplicates: 0, disabled: true };

    let lockAcquired = false;
    if (this.redis.isReady()) {
      lockAcquired = await this.redis.setNX(
        FEED_SCORE_LOCK_KEY,
        'locked',
        FEED_SCORE_LOCK_TTL_SECONDS,
      );
      if (!lockAcquired) {
        this.logger.debug('Home feed score: another replica holds the lock, skipping');
        return { scored: 0, duplicates: 0, skippedDueToLock: true };
      }
    } else {
      this.logger.warn('Home feed score: Redis not ready, running without lock');
    }

    const started = Date.now();
    try {
      const result = await this.scoreAll();
      this.logger.log(
        `FEED_SCORE_DONE scored=${result.scored} duplicates=${result.duplicates} ms=${Date.now() - started}`,
      );
      return result;
    } catch (err) {
      this.logger.error(`FEED_SCORE_FAILED ${(err as Error).message}`);
      return undefined;
    } finally {
      if (lockAcquired) await this.redis.del(FEED_SCORE_LOCK_KEY).catch(() => undefined);
    }
  }

  async scoreAll(now: Date = new Date()): Promise<FeedScoreRunResult> {
    let scored = 0;
    let cursor: string | undefined;
    for (;;) {
      const rows: ScoreRow[] = await this.prisma.feedItem.findMany({
        where: { isVisible: true, ...(cursor ? { id: { gt: cursor } } : {}) },
        orderBy: { id: 'asc' },
        take: FEED_SCORE_BATCH_SIZE,
        select: {
          id: true,
          entityType: true,
          entityId: true,
          sellerId: true,
          qualityScore: true,
          publishedAt: true,
        },
      });
      if (rows.length === 0) break;
      scored += await this.scoreBatch(rows, now);
      cursor = rows[rows.length - 1].id;
      if (rows.length < FEED_SCORE_BATCH_SIZE) break;
    }
    const duplicates = await this.markDuplicates();
    return { scored, duplicates };
  }

  /** Scores one batch and writes it with a single UPDATE. Returns rows written. */
  async scoreBatch(rows: ScoreRow[], now: Date): Promise<number> {
    const sellerIds = [...new Set(rows.map((r) => r.sellerId))];
    const [trustBySeller, noReplySellers] = await Promise.all([
      this.loadSellerTrust(sellerIds),
      this.findNoReplySellers(sellerIds, now),
    ]);

    const signals = new Map<string, EntitySignals>();
    const byType = new Map<FeedEntityType, string[]>();
    for (const row of rows) {
      if (!isFeedEntityType(row.entityType)) continue;
      const ids = byType.get(row.entityType) ?? [];
      ids.push(row.entityId);
      byType.set(row.entityType, ids);
    }
    for (const [entityType, ids] of byType) {
      const typeSignals = await this.loadEntitySignals(entityType, ids, now);
      for (const [entityId, s] of typeSignals) signals.set(`${entityType}:${entityId}`, s);
    }

    const staleBefore = new Date(now.getTime() - STALE_AFTER_DAYS * DAY_MS);
    const ids: string[] = [];
    const trust: number[] = [];
    const popularity: number[] = [];
    const base: number[] = [];
    const flags: string[] = [];

    for (const row of rows) {
      if (!isFeedEntityType(row.entityType)) continue;
      const s = signals.get(`${row.entityType}:${row.entityId}`) ?? emptySignals();
      const t = trustBySeller.get(row.sellerId) ?? sellerTrustScore(newSellerInput());
      const useStats = s.impressions > 0;
      const p = popularityScore({
        favorites: useStats ? s.statFavorites : s.favorites,
        chats: useStats ? s.statChats : s.chats,
        detailOpens: s.detailOpens,
        impressions: s.impressions,
        viewCount: s.viewCount,
      });
      const rowFlags: PenaltyFlag[] = [];
      if (s.openReports > 0) rowFlags.push('OPEN_REPORT');
      if (noReplySellers.has(row.sellerId)) rowFlags.push('NO_REPLY');
      if (row.publishedAt < staleBefore && s.recentFavorites === 0 && s.recentChats === 0) {
        rowFlags.push('STALE');
      }
      ids.push(row.id);
      trust.push(t);
      popularity.push(p);
      base.push(
        baseScore({
          freshness: freshnessScore(row.entityType, row.publishedAt, now),
          quality: row.qualityScore,
          trust: t,
          popularity: p,
          penaltyFlags: rowFlags,
        }),
      );
      flags.push(rowFlags.join(','));
    }
    if (ids.length === 0) return 0;

    // One UPDATE per batch. Rows hidden since they were read are left alone;
    // DUPLICATE is cleared here and set again by markDuplicates().
    return this.prisma.$executeRaw`
      UPDATE "feed_items" AS f
      SET "trustScore" = v.trust,
          "popularityScore" = v.popularity,
          "baseScore" = v.base,
          "penaltyFlags" = CASE WHEN v.flags = '' THEN ARRAY[]::TEXT[] ELSE string_to_array(v.flags, ',') END,
          "scoredAt" = ${now}
      FROM unnest(
        ${ids}::text[],
        ${trust}::double precision[],
        ${popularity}::double precision[],
        ${base}::double precision[],
        ${flags}::text[]
      ) AS v(id, trust, popularity, base, flags)
      WHERE f."id" = v.id AND f."isVisible" = true`;
  }

  /** Seller trust for each id; sellers with no stats row use neutral reply data. */
  async loadSellerTrust(sellerIds: string[]): Promise<Map<string, number>> {
    const [users, stats] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: sellerIds } },
        select: {
          id: true,
          isVerified: true,
          phoneVerifiedAt: true,
          averageRating: true,
          reviewCount: true,
        },
      }),
      this.prisma.feedSellerStat.findMany({
        where: { userId: { in: sellerIds } },
        select: {
          userId: true,
          conversationsCount: true,
          replyRate: true,
          medianReplyMinutes: true,
        },
      }),
    ]);
    const statById = new Map(stats.map((s) => [s.userId, s]));
    const result = new Map<string, number>();
    for (const u of users) {
      const stat = statById.get(u.id);
      result.set(
        u.id,
        sellerTrustScore({
          isVerified: u.isVerified,
          phoneVerified: u.phoneVerifiedAt != null,
          averageRating: u.averageRating,
          reviewCount: u.reviewCount,
          conversationsCount: stat?.conversationsCount ?? 0,
          replyRate: stat?.replyRate ?? null,
          medianReplyMinutes: stat?.medianReplyMinutes ?? null,
        }),
      );
    }
    return result;
  }

  /**
   * Sellers with a chat that someone else started, whose newest message is
   * from the other side and older than NO_REPLY_AFTER_HOURS (within the last
   * NO_REPLY_LOOKBACK_DAYS). Plan: "البايع مردش 72 ساعة".
   */
  async findNoReplySellers(sellerIds: string[], now: Date): Promise<Set<string>> {
    if (sellerIds.length === 0) return new Set();
    const before = new Date(now.getTime() - NO_REPLY_AFTER_HOURS * 3_600_000);
    const since = new Date(now.getTime() - NO_REPLY_LOOKBACK_DAYS * DAY_MS);
    const rows = await this.prisma.$queryRaw<{ userId: string }[]>`
      SELECT DISTINCT cp."userId" AS "userId"
      FROM "conversation_participants" cp
      JOIN LATERAL (
        SELECT m."senderId", m."createdAt" FROM "messages" m
        WHERE m."conversationId" = cp."conversationId" AND m."isDeleted" = false
        ORDER BY m."createdAt" DESC LIMIT 1
      ) last_msg ON true
      JOIN LATERAL (
        SELECT m."senderId" FROM "messages" m
        WHERE m."conversationId" = cp."conversationId" AND m."isDeleted" = false
        ORDER BY m."createdAt" ASC LIMIT 1
      ) first_msg ON true
      WHERE cp."userId" = ANY(${sellerIds}::text[])
        AND first_msg."senderId" <> cp."userId"
        AND last_msg."senderId" <> cp."userId"
        AND last_msg."createdAt" < ${before}
        AND last_msg."createdAt" >= ${since}`;
    return new Set(rows.map((r) => r.userId));
  }

  async loadEntitySignals(
    entityType: FeedEntityType,
    entityIds: string[],
    now: Date,
  ): Promise<Map<string, EntitySignals>> {
    const config = FEED_ENTITY_CONFIG[entityType];
    const recentSince = new Date(now.getTime() - STALE_AFTER_DAYS * DAY_MS);
    const statsSince = new Date(now.getTime() - POPULARITY_WINDOW_DAYS * DAY_MS);
    const delegate = this.prisma[config.delegate] as unknown as ViewCountDelegate;

    const [views, favorites, recentFavorites, chats, recentChats, reports, stats] =
      await Promise.all([
        delegate.findMany({
          where: { id: { in: entityIds } },
          select: { id: true, viewCount: true },
        }),
        this.prisma.favorite.groupBy({
          by: ['entityId'],
          where: { entityType, entityId: { in: entityIds } },
          _count: { _all: true },
        }),
        this.prisma.favorite.groupBy({
          by: ['entityId'],
          where: { entityType, entityId: { in: entityIds }, createdAt: { gte: recentSince } },
          _count: { _all: true },
        }),
        this.prisma.conversation.groupBy({
          by: ['entityId'],
          where: { entityType, entityId: { in: entityIds } },
          _count: { _all: true },
        }),
        this.prisma.conversation.groupBy({
          by: ['entityId'],
          where: { entityType, entityId: { in: entityIds }, createdAt: { gte: recentSince } },
          _count: { _all: true },
        }),
        this.prisma.report.groupBy({
          by: ['targetId'],
          where: {
            targetType: 'LISTING',
            targetModel: config.delegate,
            targetId: { in: entityIds },
            status: 'OPEN',
          },
          _count: { _all: true },
        }),
        this.prisma.listingDailyStat.groupBy({
          by: ['entityId'],
          where: { entityType, entityId: { in: entityIds }, day: { gte: statsSince } },
          _sum: { impressions: true, detailOpens: true, favorites: true, chats: true },
        }),
      ]);

    const result = new Map<string, EntitySignals>();
    const get = (id: string) => {
      let s = result.get(id);
      if (!s) {
        s = emptySignals();
        result.set(id, s);
      }
      return s;
    };
    for (const v of views) get(v.id).viewCount = v.viewCount;
    for (const f of favorites) get(f.entityId).favorites = f._count._all;
    for (const f of recentFavorites) get(f.entityId).recentFavorites = f._count._all;
    for (const c of chats) get(c.entityId).chats = c._count._all;
    for (const c of recentChats) get(c.entityId).recentChats = c._count._all;
    for (const r of reports) get(r.targetId).openReports = r._count._all;
    for (const st of stats) {
      const s = get(st.entityId);
      s.impressions = st._sum.impressions ?? 0;
      s.detailOpens = st._sum.detailOpens ?? 0;
      s.statFavorites = st._sum.favorites ?? 0;
      s.statChats = st._sum.chats ?? 0;
    }
    return result;
  }

  /**
   * Same seller + same title + same price: keep the best row (highest base
   * score, then newest) and flag the rest DUPLICATE, so the page builder
   * shows one of them (plan 4.1). The flag changes no score.
   */
  async markDuplicates(): Promise<number> {
    const groups = await this.prisma.$queryRaw<{ dedupeKey: string }[]>`
      SELECT "dedupeKey" FROM "feed_items"
      WHERE "isVisible" = true AND "dedupeKey" IS NOT NULL
      GROUP BY "dedupeKey" HAVING COUNT(*) > 1`;
    let flagged = 0;
    for (let i = 0; i < groups.length; i += FEED_SCORE_BATCH_SIZE) {
      const keys = groups.slice(i, i + FEED_SCORE_BATCH_SIZE).map((g) => g.dedupeKey);
      const rows = await this.prisma.feedItem.findMany({
        where: { isVisible: true, dedupeKey: { in: keys } },
        select: { id: true, dedupeKey: true, baseScore: true, publishedAt: true },
      });
      const losers = pickDuplicateLosers(rows);
      if (losers.length === 0) continue;
      flagged += await this.prisma.$executeRaw`
        UPDATE "feed_items"
        SET "penaltyFlags" = array_append("penaltyFlags", 'DUPLICATE')
        WHERE "id" = ANY(${losers}::text[]) AND NOT ('DUPLICATE' = ANY("penaltyFlags"))`;
    }
    return flagged;
  }
}

/** Ids that lose within their dedupe group: lower base score, then older, then larger id. */
export function pickDuplicateLosers(
  rows: { id: string; dedupeKey: string | null; baseScore: number; publishedAt: Date }[],
): string[] {
  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    if (!row.dedupeKey) continue;
    const list = groups.get(row.dedupeKey) ?? [];
    list.push(row);
    groups.set(row.dedupeKey, list);
  }
  const losers: string[] = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.sort(
      (a, b) =>
        b.baseScore - a.baseScore ||
        b.publishedAt.getTime() - a.publishedAt.getTime() ||
        a.id.localeCompare(b.id),
    );
    for (const row of list.slice(1)) losers.push(row.id);
  }
  return losers;
}

function emptySignals(): EntitySignals {
  return {
    viewCount: 0,
    favorites: 0,
    chats: 0,
    recentFavorites: 0,
    recentChats: 0,
    openReports: 0,
    impressions: 0,
    detailOpens: 0,
    statFavorites: 0,
    statChats: 0,
  };
}

function newSellerInput() {
  return {
    isVerified: false,
    phoneVerified: false,
    averageRating: null,
    reviewCount: 0,
    conversationsCount: 0,
    replyRate: null,
    medianReplyMinutes: null,
  };
}
