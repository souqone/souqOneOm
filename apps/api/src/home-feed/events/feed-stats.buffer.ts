import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { FeedEntityType, isFeedEntityType } from '../home-feed.constants';

/** Counters waiting for the next flush, one hash field per listing, day and column. */
export const FEED_STATS_BUFFER_KEY = 'home:stats:units';
/** The batch being written; a crash leaves it here and the next flush writes it. */
export const FEED_STATS_FLUSHING_KEY = 'home:stats:units:flushing';
export const FEED_STATS_FLUSH_LOCK_KEY = 'lock:home-feed-stats-flush';
export const FEED_STATS_FLUSH_LOCK_TTL_SECONDS = 50;

export const STAT_METRICS = ['impressions', 'detailOpens', 'favorites', 'chats'] as const;
export type StatMetric = (typeof STAT_METRICS)[number];

/**
 * Counts are kept in half units, so G2's "new or unconfirmed account counts
 * half" stays exact: a full count adds 2, a half count adds 1, and the flush
 * writes whole numbers and keeps an odd half for later.
 */
export const FULL_UNITS = 2;
export const HALF_UNITS = 1;

export interface StatIncrement {
  entityType: FeedEntityType;
  entityId: string;
  /** YYYY-MM-DD in Oman time. */
  day: string;
  metric: StatMetric;
  units: number;
}

export interface FeedStatsFlushResult {
  rows: number;
  skippedDueToLock?: boolean;
  failed?: boolean;
}

const FIELD_SEP = '|';
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function statField(
  inc: Pick<StatIncrement, 'entityType' | 'entityId' | 'day' | 'metric'>,
): string {
  return [inc.entityType, inc.entityId, inc.day, inc.metric].join(FIELD_SEP);
}

export function parseStatField(field: string): Omit<StatIncrement, 'units'> | null {
  const parts = field.split(FIELD_SEP);
  if (parts.length !== 4) return null;
  const [entityType, entityId, day, metric] = parts;
  if (!isFeedEntityType(entityType) || !entityId || !DAY_RE.test(day)) return null;
  if (!(STAT_METRICS as readonly string[]).includes(metric)) return null;
  return { entityType, entityId, day, metric: metric as StatMetric };
}

interface StatRow {
  entityType: string;
  entityId: string;
  day: string;
  impressions: number;
  detailOpens: number;
  favorites: number;
  chats: number;
}

/**
 * Turns a buffer snapshot into whole-number rows plus the odd half units to
 * keep. Pure, so it is tested without Redis.
 */
export function splitBuffer(hash: Record<string, string>): {
  rows: StatRow[];
  leftovers: Array<{ field: string; units: number }>;
} {
  const byRow = new Map<string, StatRow>();
  const leftovers: Array<{ field: string; units: number }> = [];
  for (const [field, raw] of Object.entries(hash)) {
    const parsed = parseStatField(field);
    const units = Number.parseInt(raw, 10);
    if (!parsed || !Number.isFinite(units) || units <= 0) continue;
    const whole = Math.floor(units / FULL_UNITS);
    const rest = units - whole * FULL_UNITS;
    if (rest > 0) leftovers.push({ field, units: rest });
    if (whole === 0) continue;
    const rowKey = [parsed.entityType, parsed.entityId, parsed.day].join(FIELD_SEP);
    let row = byRow.get(rowKey);
    if (!row) {
      row = {
        entityType: parsed.entityType,
        entityId: parsed.entityId,
        day: parsed.day,
        impressions: 0,
        detailOpens: 0,
        favorites: 0,
        chats: 0,
      };
      byRow.set(rowKey, row);
    }
    row[parsed.metric] += whole;
  }
  return { rows: [...byRow.values()], leftovers };
}

/**
 * Home plan 3.3: impressions, detail opens, favourites and chats are counted
 * in Redis and written to listing_daily_stats once a minute, like the listing
 * view counter. Recording never fails the request that caused it.
 */
@Injectable()
export class FeedStatsBuffer {
  private readonly logger = new Logger(FeedStatsBuffer.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async add(increments: readonly StatIncrement[]): Promise<boolean> {
    if (increments.length === 0) return true;
    try {
      if (!this.redis.isReady()) return false;
      const client = this.redis.getClient();
      const pipeline = client.pipeline();
      for (const inc of increments) {
        if (inc.units > 0) pipeline.hincrby(FEED_STATS_BUFFER_KEY, statField(inc), inc.units);
      }
      await pipeline.exec();
      return true;
    } catch (err) {
      this.logger.warn(`home stats buffer write failed: ${(err as Error).message}`);
      return false;
    }
  }

  @Cron('*/1 * * * *', { name: 'home-feed-stats-flush' })
  async flush(): Promise<FeedStatsFlushResult> {
    if (!this.redis.isReady()) return { rows: 0 };
    const lock = await this.redis.trySetNX(
      FEED_STATS_FLUSH_LOCK_KEY,
      'locked',
      FEED_STATS_FLUSH_LOCK_TTL_SECONDS,
    );
    if (lock !== 'acquired') return { rows: 0, skippedDueToLock: lock === 'exists' };
    try {
      return await this.flushLocked();
    } finally {
      await this.redis.del(FEED_STATS_FLUSH_LOCK_KEY).catch(() => undefined);
    }
  }

  private async flushLocked(): Promise<FeedStatsFlushResult> {
    const client = this.redis.getClient();
    // A batch left by a crash is written first; otherwise take the live buffer.
    if (!(await client.exists(FEED_STATS_FLUSHING_KEY))) {
      if (!(await client.exists(FEED_STATS_BUFFER_KEY))) return { rows: 0 };
      await client.rename(FEED_STATS_BUFFER_KEY, FEED_STATS_FLUSHING_KEY);
    }
    const hash = await client.hgetall(FEED_STATS_FLUSHING_KEY);
    const { rows, leftovers } = splitBuffer(hash);
    try {
      if (rows.length > 0) await this.writeRows(rows);
    } catch (err) {
      // Put every unit back so nothing is lost; the next minute tries again.
      const back = client.pipeline();
      for (const [field, units] of Object.entries(hash))
        back.hincrby(FEED_STATS_BUFFER_KEY, field, Number(units) || 0);
      back.del(FEED_STATS_FLUSHING_KEY);
      await back.exec();
      this.logger.error(`HOME_STATS_FLUSH_FAILED rows=${rows.length} ${(err as Error).message}`);
      return { rows: 0, failed: true };
    }
    const done = client.pipeline();
    for (const l of leftovers) done.hincrby(FEED_STATS_BUFFER_KEY, l.field, l.units);
    done.del(FEED_STATS_FLUSHING_KEY);
    await done.exec();
    if (rows.length > 0) this.logger.log(`HOME_STATS_FLUSHED rows=${rows.length}`);
    return { rows: rows.length };
  }

  private async writeRows(rows: readonly StatRow[]): Promise<void> {
    const now = new Date();
    await this.prisma.$executeRaw`
      INSERT INTO "listing_daily_stats"
        ("id", "entityType", "entityId", "day", "impressions", "detailOpens", "favorites", "chats", "updatedAt")
      SELECT gen_random_uuid()::text, t."entityType", t."entityId", t."day"::date,
             t."impressions", t."detailOpens", t."favorites", t."chats", ${now}
      FROM unnest(
        ${rows.map((r) => r.entityType)}::text[],
        ${rows.map((r) => r.entityId)}::text[],
        ${rows.map((r) => r.day)}::text[],
        ${rows.map((r) => r.impressions)}::int[],
        ${rows.map((r) => r.detailOpens)}::int[],
        ${rows.map((r) => r.favorites)}::int[],
        ${rows.map((r) => r.chats)}::int[]
      ) AS t("entityType", "entityId", "day", "impressions", "detailOpens", "favorites", "chats")
      ON CONFLICT ("entityType", "entityId", "day") DO UPDATE SET
        "impressions" = "listing_daily_stats"."impressions" + EXCLUDED."impressions",
        "detailOpens" = "listing_daily_stats"."detailOpens" + EXCLUDED."detailOpens",
        "favorites" = "listing_daily_stats"."favorites" + EXCLUDED."favorites",
        "chats" = "listing_daily_stats"."chats" + EXCLUDED."chats",
        "updatedAt" = EXCLUDED."updatedAt"
    `;
  }
}
