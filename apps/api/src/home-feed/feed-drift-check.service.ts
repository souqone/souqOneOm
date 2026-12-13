import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { buildVisibleWhere } from '../search/search-visibility';
import {
  FEED_ENTITY_CONFIG,
  FEED_ENTITY_TYPES,
  FEED_PROJECTION_BACKOFF_DELAY_MS,
  FEED_PROJECTION_JOB,
  FEED_PROJECTION_JOB_ATTEMPTS,
  FEED_PROJECTION_QUEUE,
  FeedEntityType,
  isFeedProjectionEnabled,
} from './home-feed.constants';

export const FEED_DRIFT_LOCK_KEY = 'lock:home-feed-drift-check';
export const FEED_DRIFT_LOCK_TTL_SECONDS = 30 * 60;
/** Ids read per query when listing visible rows. */
export const FEED_DRIFT_PAGE_SIZE = 5_000;
/** Most projection jobs queued per run, all listing types together. */
export const FEED_DRIFT_ENQUEUE_CAP = 1_000;

export interface FeedTypeDrift {
  entityType: FeedEntityType;
  sourceVisible: number;
  feedVisible: number;
  /** Visible listing with no visible feed row. */
  missing: number;
  /** Visible feed row whose listing is no longer visible (or gone). */
  stale: number;
  enqueued: number;
  error?: string;
}

export interface FeedDriftResult {
  types: FeedTypeDrift[];
  enqueueCapHit: boolean;
  skippedDueToLock?: boolean;
  disabled?: boolean;
}

type IdPageDelegate = {
  findMany(args: {
    where: Record<string, unknown>;
    select: { id: true };
    orderBy: { id: 'asc' };
    take: number;
  }): Promise<{ id: string }[]>;
};

/**
 * Daily check that feed_items matches the listing tables (plan 3.2, G19),
 * like search-drift-check. It never writes feed rows itself: every
 * difference is queued as a projection job, and the worker reads the
 * listing and decides. Capped per run so a large gap is closed over a few nights.
 */
@Injectable()
export class FeedDriftCheckService {
  private readonly logger = new Logger(FeedDriftCheckService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    @InjectQueue(FEED_PROJECTION_QUEUE) private readonly feedProjectionQueue: Queue,
  ) {}

  // 03:40 Oman time, after the seller stats and away from the search drift check.
  @Cron('40 3 * * *', { name: 'home-feed-drift-check', timeZone: 'Asia/Muscat' })
  async runNightly(): Promise<FeedDriftResult | undefined> {
    if (!isFeedProjectionEnabled()) return { types: [], enqueueCapHit: false, disabled: true };

    let lockAcquired = false;
    if (this.redis.isReady()) {
      lockAcquired = await this.redis.setNX(
        FEED_DRIFT_LOCK_KEY,
        'locked',
        FEED_DRIFT_LOCK_TTL_SECONDS,
      );
      if (!lockAcquired) {
        this.logger.debug('Home feed drift check: another replica holds the lock, skipping');
        return { types: [], enqueueCapHit: false, skippedDueToLock: true };
      }
    } else {
      this.logger.warn('Home feed drift check: Redis not ready, running without lock');
    }

    try {
      return await this.checkAndHeal();
    } catch (err) {
      this.logger.error(`FEED_DRIFT_FAILED ${(err as Error).message}`);
      return undefined;
    } finally {
      if (lockAcquired) await this.redis.del(FEED_DRIFT_LOCK_KEY).catch(() => undefined);
    }
  }

  async checkAndHeal(): Promise<FeedDriftResult> {
    const result: FeedDriftResult = { types: [], enqueueCapHit: false };
    let budget = FEED_DRIFT_ENQUEUE_CAP;

    for (const entityType of FEED_ENTITY_TYPES) {
      const entry: FeedTypeDrift = {
        entityType,
        sourceVisible: 0,
        feedVisible: 0,
        missing: 0,
        stale: 0,
        enqueued: 0,
      };
      try {
        const source = await this.visibleSourceIds(entityType);
        const feed = await this.visibleFeedIds(entityType);
        entry.sourceVisible = source.size;
        entry.feedVisible = feed.size;
        const missing = [...source].filter((id) => !feed.has(id));
        const stale = [...feed].filter((id) => !source.has(id));
        entry.missing = missing.length;
        entry.stale = stale.length;

        const toQueue = [...missing, ...stale].slice(0, Math.max(0, budget));
        if (toQueue.length < missing.length + stale.length) result.enqueueCapHit = true;
        if (toQueue.length > 0) {
          await this.feedProjectionQueue.addBulk(
            toQueue.map((entityId) => ({
              name: FEED_PROJECTION_JOB,
              data: { entityType, entityId, action: 'DRIFT_CHECK' },
              opts: {
                attempts: FEED_PROJECTION_JOB_ATTEMPTS,
                backoff: { type: 'exponential', delay: FEED_PROJECTION_BACKOFF_DELAY_MS },
                removeOnComplete: true,
              },
            })),
          );
          budget -= toQueue.length;
          entry.enqueued = toQueue.length;
        }

        if (entry.missing > 0 || entry.stale > 0) {
          this.logger.warn(
            `FEED_DRIFT entityType=${entityType} source=${entry.sourceVisible} feed=${entry.feedVisible} ` +
              `missing=${entry.missing} stale=${entry.stale} enqueued=${entry.enqueued} ` +
              `sample=${[...missing, ...stale].slice(0, 10).join(',')}`,
          );
        }
      } catch (err) {
        entry.error = (err as Error).message;
        this.logger.error(`FEED_DRIFT_TYPE_FAILED entityType=${entityType} ${entry.error}`);
      }
      result.types.push(entry);
    }

    const total = result.types.reduce((n, t) => n + t.missing + t.stale, 0);
    this.logger.log(`FEED_DRIFT_DONE differences=${total} capHit=${result.enqueueCapHit}`);
    return result;
  }

  /** Ids the listing table shows publicly, by the same rule search uses. */
  async visibleSourceIds(entityType: FeedEntityType): Promise<Set<string>> {
    const config = FEED_ENTITY_CONFIG[entityType];
    const delegate = this.prisma[config.delegate] as unknown as IdPageDelegate;
    const where = buildVisibleWhere(config.index);
    const ids = new Set<string>();
    let cursor: string | undefined;
    for (;;) {
      const page = await delegate.findMany({
        where: cursor ? { AND: [where, { id: { gt: cursor } }] } : where,
        select: { id: true },
        orderBy: { id: 'asc' },
        take: FEED_DRIFT_PAGE_SIZE,
      });
      for (const row of page) ids.add(row.id);
      if (page.length < FEED_DRIFT_PAGE_SIZE) break;
      cursor = page[page.length - 1].id;
    }
    return ids;
  }

  async visibleFeedIds(entityType: FeedEntityType): Promise<Set<string>> {
    const ids = new Set<string>();
    let cursor: string | undefined;
    for (;;) {
      const page = await this.prisma.feedItem.findMany({
        where: { entityType, isVisible: true, ...(cursor ? { entityId: { gt: cursor } } : {}) },
        select: { entityId: true },
        orderBy: { entityId: 'asc' },
        take: FEED_DRIFT_PAGE_SIZE,
      });
      for (const row of page) ids.add(row.entityId);
      if (page.length < FEED_DRIFT_PAGE_SIZE) break;
      cursor = page[page.length - 1].entityId;
    }
    return ids;
  }
}
