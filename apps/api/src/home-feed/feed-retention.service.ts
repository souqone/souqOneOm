import { Injectable, Logger } from '@nestjs/common';
import { FeedSubjectType } from '@prisma/client';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

export const FEED_RETENTION_LOCK_KEY = 'lock:home-feed-retention';
export const FEED_RETENTION_LOCK_TTL_SECONDS = 30 * 60;
/** For listing_daily_stats rows. */
export const DAILY_STATS_RETENTION_DAYS = 180;
/** For user_search_events rows. */
export const SEARCH_EVENTS_RETENTION_DAYS = 90;
/**
 * Privacy policy: an interest profile that hasn't been updated for 180 days is
 * deleted, and so is a device's personalisation setting that only holds the
 * default (enabled). A device's "off" choice is kept so it stays honoured.
 */
export const INTERESTS_RETENTION_DAYS = 180;
/** For what the similar rows served and what was opened. */
export const SIMILAR_LOG_RETENTION_DAYS = 180;

export interface FeedRetentionResult {
  dailyStatsDeleted: number;
  searchEventsDeleted: number;
  interestsDeleted: number;
  deviceSettingsDeleted: number;
  similarLogDeleted: number;
  skippedDueToLock?: boolean;
}

/**
 * Deletes old home feed data every night. It runs even when the feed switch
 * is off, because keeping data past its retention is never the safe choice.
 */
@Injectable()
export class FeedRetentionService {
  private readonly logger = new Logger(FeedRetentionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Cron('50 3 * * *', { name: 'home-feed-retention', timeZone: 'Asia/Muscat' })
  async runNightly(): Promise<FeedRetentionResult | undefined> {
    let lockAcquired = false;
    if (this.redis.isReady()) {
      lockAcquired = await this.redis.setNX(
        FEED_RETENTION_LOCK_KEY,
        'locked',
        FEED_RETENTION_LOCK_TTL_SECONDS,
      );
      if (!lockAcquired) {
        this.logger.debug('Home feed retention: another replica holds the lock, skipping');
        return {
          dailyStatsDeleted: 0,
          searchEventsDeleted: 0,
          interestsDeleted: 0,
          deviceSettingsDeleted: 0,
          similarLogDeleted: 0,
          skippedDueToLock: true,
        };
      }
    } else {
      this.logger.warn('Home feed retention: Redis not ready, running without lock');
    }

    try {
      const result = await this.purge();
      this.logger.log(
        `FEED_RETENTION_DONE dailyStats=${result.dailyStatsDeleted} searchEvents=${result.searchEventsDeleted} interests=${result.interestsDeleted} deviceSettings=${result.deviceSettingsDeleted} similarLog=${result.similarLogDeleted}`,
      );
      return result;
    } catch (err) {
      this.logger.error(`FEED_RETENTION_FAILED ${(err as Error).message}`);
      return undefined;
    } finally {
      if (lockAcquired) await this.redis.del(FEED_RETENTION_LOCK_KEY).catch(() => undefined);
    }
  }

  async purge(now: Date = new Date()): Promise<FeedRetentionResult> {
    const statsBefore = utcDateOnly(
      new Date(now.getTime() - DAILY_STATS_RETENTION_DAYS * 86_400_000),
    );
    const searchesBefore = new Date(now.getTime() - SEARCH_EVENTS_RETENTION_DAYS * 86_400_000);
    const interestsBefore = new Date(now.getTime() - INTERESTS_RETENTION_DAYS * 86_400_000);
    const similarBefore = new Date(now.getTime() - SIMILAR_LOG_RETENTION_DAYS * 86_400_000);
    const [stats, searches, interests, deviceSettings, servings, similarEvents, viewLog] = await Promise.all([
      this.prisma.listingDailyStat.deleteMany({ where: { day: { lt: statsBefore } } }),
      this.prisma.userSearchEvent.deleteMany({ where: { createdAt: { lt: searchesBefore } } }),
      this.prisma.userInterest.deleteMany({ where: { updatedAt: { lt: interestsBefore } } }),
      this.prisma.feedPersonalizationSetting.deleteMany({
        where: {
          subjectType: FeedSubjectType.DEVICE,
          enabled: true,
          updatedAt: { lt: interestsBefore },
        },
      }),
      this.prisma.similarServing.deleteMany({ where: { createdAt: { lt: similarBefore } } }),
      this.prisma.similarEvent.deleteMany({ where: { at: { lt: similarBefore } } }),
      this.prisma.listingViewLog.deleteMany({ where: { day: { lt: utcDateOnly(similarBefore) } } }),
    ]);
    return {
      dailyStatsDeleted: stats.count,
      searchEventsDeleted: searches.count,
      interestsDeleted: interests.count,
      deviceSettingsDeleted: deviceSettings.count,
      similarLogDeleted: servings.count + similarEvents.count + viewLog.count,
    };
  }
}

/** `day` is a DATE column; compare with midnight UTC of the cutoff day. */
function utcDateOnly(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}
