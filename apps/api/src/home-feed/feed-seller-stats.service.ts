import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { isFeedProjectionEnabled } from './home-feed.constants';

export const FEED_SELLER_STATS_LOCK_KEY = 'lock:home-feed-seller-stats';
export const FEED_SELLER_STATS_LOCK_TTL_SECONDS = 60 * 60;
/** Chats started in this window count toward reply rate and speed. */
export const SELLER_STATS_WINDOW_DAYS = 90;

export interface SellerStatsRunResult {
  sellers: number;
  removed: number;
  skippedDueToLock?: boolean;
  disabled?: boolean;
}

/**
 * Nightly seller reply stats (G16): reply speed isn't stored anywhere today,
 * so it is worked out from messages. For each seller with a visible feed row:
 * chats someone else started in the last 90 days, how many the seller
 * answered, the median minutes to the first answer, and the last answer time.
 * Sellers that no longer qualify lose their row, so the score job treats them
 * as neutral.
 */
@Injectable()
export class FeedSellerStatsService {
  private readonly logger = new Logger(FeedSellerStatsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  // 02:20 Oman time, a quiet hour, away from the search drift check.
  @Cron('20 2 * * *', { name: 'home-feed-seller-stats', timeZone: 'Asia/Muscat' })
  async runNightly(): Promise<SellerStatsRunResult | undefined> {
    if (!isFeedProjectionEnabled()) return { sellers: 0, removed: 0, disabled: true };

    let lockAcquired = false;
    if (this.redis.isReady()) {
      lockAcquired = await this.redis.setNX(
        FEED_SELLER_STATS_LOCK_KEY,
        'locked',
        FEED_SELLER_STATS_LOCK_TTL_SECONDS,
      );
      if (!lockAcquired) {
        this.logger.debug('Seller stats: another replica holds the lock, skipping');
        return { sellers: 0, removed: 0, skippedDueToLock: true };
      }
    } else {
      this.logger.warn('Seller stats: Redis not ready, running without lock');
    }

    const started = Date.now();
    try {
      const result = await this.recompute();
      this.logger.log(
        `FEED_SELLER_STATS_DONE sellers=${result.sellers} removed=${result.removed} ms=${Date.now() - started}`,
      );
      return result;
    } catch (err) {
      this.logger.error(`FEED_SELLER_STATS_FAILED ${(err as Error).message}`);
      return undefined;
    } finally {
      if (lockAcquired) await this.redis.del(FEED_SELLER_STATS_LOCK_KEY).catch(() => undefined);
    }
  }

  async recompute(now: Date = new Date()): Promise<SellerStatsRunResult> {
    const since = new Date(now.getTime() - SELLER_STATS_WINDOW_DAYS * 86_400_000);
    const [sellers, removed] = await this.prisma.$transaction([
      this.prisma.$executeRaw`
        WITH sellers AS (
          SELECT DISTINCT "sellerId" AS id FROM "feed_items" WHERE "isVisible" = true
        ),
        chats AS (
          SELECT cp."userId" AS seller,
                 first_msg."createdAt" AS first_at,
                 (
                   SELECT MIN(m."createdAt") FROM "messages" m
                   WHERE m."conversationId" = cp."conversationId"
                     AND m."senderId" = cp."userId"
                     AND m."isDeleted" = false
                     AND m."createdAt" > first_msg."createdAt"
                 ) AS reply_at
          FROM "conversation_participants" cp
          JOIN sellers s ON s.id = cp."userId"
          JOIN LATERAL (
            SELECT m."senderId", m."createdAt" FROM "messages" m
            WHERE m."conversationId" = cp."conversationId" AND m."isDeleted" = false
            ORDER BY m."createdAt" ASC LIMIT 1
          ) first_msg ON true
          WHERE first_msg."senderId" <> cp."userId"
            AND first_msg."createdAt" >= ${since}
        ),
        agg AS (
          SELECT seller,
                 COUNT(*)::int AS conversations,
                 COUNT(reply_at)::int AS replied,
                 PERCENTILE_CONT(0.5) WITHIN GROUP (
                   ORDER BY EXTRACT(EPOCH FROM (reply_at - first_at)) / 60.0
                 ) AS median_minutes,
                 MAX(reply_at) AS last_reply
          FROM chats
          GROUP BY seller
        )
        INSERT INTO "feed_seller_stats"
          ("userId", "conversationsCount", "repliedCount", "replyRate", "medianReplyMinutes", "lastReplyAt", "computedAt")
        SELECT seller, conversations, replied, replied::double precision / conversations,
               median_minutes, last_reply, ${now}
        FROM agg
        ON CONFLICT ("userId") DO UPDATE SET
          "conversationsCount" = EXCLUDED."conversationsCount",
          "repliedCount" = EXCLUDED."repliedCount",
          "replyRate" = EXCLUDED."replyRate",
          "medianReplyMinutes" = EXCLUDED."medianReplyMinutes",
          "lastReplyAt" = EXCLUDED."lastReplyAt",
          "computedAt" = EXCLUDED."computedAt"`,
      this.prisma.feedSellerStat.deleteMany({ where: { computedAt: { lt: now } } }),
    ]);
    return { sellers, removed: removed.count };
  }
}
