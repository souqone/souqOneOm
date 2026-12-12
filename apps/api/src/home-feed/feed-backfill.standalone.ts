/**
 * One-time home feed fill (plan 3.2, G19). Run it after the projection worker
 * is live, so a listing that changes during the fill is caught by its own
 * outbox event; the run is safe to repeat.
 *
 * 1. Projects every publicly visible listing of the six sections into
 *    feed_items, through the same FeedProjectionService the worker uses.
 * 2. Works out seller reply stats.
 * 3. Scores every visible feed row once, as the 15-minute job would.
 *
 * It does not start the app, the crons or the queues: only the database is used.
 *
 * Usage (from apps/api):
 *   node dist/home-feed/feed-backfill.standalone.js              full fill
 *   node dist/home-feed/feed-backfill.standalone.js --dry-run    counts only, writes nothing
 *   node dist/home-feed/feed-backfill.standalone.js --type=SPARE_PART
 */
import { Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { buildVisibleWhere } from '../search/search-visibility';
import { FeedProjectionService } from './feed-projection.service';
import { FeedScoreService } from './feed-score.service';
import { FeedSellerStatsService } from './feed-seller-stats.service';
import {
  FEED_ENTITY_CONFIG,
  FEED_ENTITY_TYPES,
  FeedEntityType,
  isFeedEntityType,
} from './home-feed.constants';

export const BACKFILL_PAGE_SIZE = 500;
/** Listings projected at the same time; low, to stay gentle on the production database. */
export const BACKFILL_CONCURRENCY = 5;

export interface BackfillOptions {
  dryRun: boolean;
  types: FeedEntityType[];
}

export interface BackfillTypeResult {
  entityType: FeedEntityType;
  visible: number;
  upsertedVisible: number;
  upsertedHidden: number;
  removed: number;
  failed: number;
}

export interface BackfillResult {
  types: BackfillTypeResult[];
  sellerStats?: number;
  scored?: number;
  duplicates?: number;
}

type IdPageDelegate = {
  findMany(args: {
    where: Record<string, unknown>;
    select: { id: true };
    orderBy: { id: 'asc' };
    take: number;
  }): Promise<{ id: string }[]>;
};

export function parseBackfillArgs(argv: string[]): BackfillOptions {
  const dryRun = argv.includes('--dry-run');
  const typeArg = argv.find((a) => a.startsWith('--type='));
  if (!typeArg) return { dryRun, types: [...FEED_ENTITY_TYPES] };
  const types = typeArg
    .slice('--type='.length)
    .split(',')
    .map((t) => t.trim().toUpperCase());
  const unknown = types.filter((t) => !isFeedEntityType(t));
  if (unknown.length > 0) {
    throw new Error(
      `Unknown --type ${unknown.join(',')}. Use one of: ${FEED_ENTITY_TYPES.join(', ')}`,
    );
  }
  return { dryRun, types: types as FeedEntityType[] };
}

export async function runFeedBackfill(
  prisma: PrismaService,
  options: BackfillOptions,
  logger: Pick<Logger, 'log' | 'warn'> = new Logger('FeedBackfill'),
): Promise<BackfillResult> {
  const projection = new FeedProjectionService(prisma);
  // The score and stats methods used here never touch Redis; the lock lives in the cron wrappers.
  const noRedis = { isReady: () => false } as unknown as RedisService;
  const result: BackfillResult = { types: [] };

  for (const entityType of options.types) {
    const config = FEED_ENTITY_CONFIG[entityType];
    const delegate = prisma[config.delegate] as unknown as IdPageDelegate;
    const where = buildVisibleWhere(config.index);
    const entry: BackfillTypeResult = {
      entityType,
      visible: 0,
      upsertedVisible: 0,
      upsertedHidden: 0,
      removed: 0,
      failed: 0,
    };
    let cursor: string | undefined;
    for (;;) {
      const page = await delegate.findMany({
        where: cursor ? { AND: [where, { id: { gt: cursor } }] } : where,
        select: { id: true },
        orderBy: { id: 'asc' },
        take: BACKFILL_PAGE_SIZE,
      });
      entry.visible += page.length;
      if (!options.dryRun) {
        for (let i = 0; i < page.length; i += BACKFILL_CONCURRENCY) {
          const chunk = page.slice(i, i + BACKFILL_CONCURRENCY);
          const outcomes = await Promise.allSettled(
            chunk.map((row) => projection.project(entityType, row.id)),
          );
          outcomes.forEach((o, j) => {
            if (o.status === 'rejected') {
              entry.failed += 1;
              logger.warn(
                `FEED_BACKFILL_FAILED entityType=${entityType} entityId=${chunk[j].id} ${String(o.reason)}`,
              );
            } else if (o.value === 'upserted-visible') entry.upsertedVisible += 1;
            else if (o.value === 'upserted-hidden') entry.upsertedHidden += 1;
            else entry.removed += 1;
          });
        }
      }
      if (page.length < BACKFILL_PAGE_SIZE) break;
      cursor = page[page.length - 1].id;
    }
    logger.log(`FEED_BACKFILL_TYPE ${JSON.stringify(entry)}`);
    result.types.push(entry);
  }

  if (!options.dryRun) {
    const stats = await new FeedSellerStatsService(prisma, noRedis).recompute();
    result.sellerStats = stats.sellers;
    const scored = await new FeedScoreService(prisma, noRedis).scoreAll();
    result.scored = scored.scored;
    result.duplicates = scored.duplicates;
  }
  return result;
}

if (require.main === module) {
  void (async () => {
    const logger = new Logger('FeedBackfill');
    let prisma: PrismaService | undefined;
    let code = 0;
    try {
      const options = parseBackfillArgs(process.argv.slice(2));
      logger.log(
        `Starting${options.dryRun ? ' (dry run, nothing is written)' : ''}: ${options.types.join(', ')}`,
      );
      prisma = new PrismaService();
      await prisma.$connect();
      const started = Date.now();
      const result = await runFeedBackfill(prisma, options, logger);
      const failed = result.types.reduce((n, t) => n + t.failed, 0);
      logger.log(`FEED_BACKFILL_DONE ms=${Date.now() - started} ${JSON.stringify(result)}`);
      code = failed > 0 ? 2 : 0;
    } catch (err) {
      logger.error(`FEED_BACKFILL_ERROR ${(err as Error).message}`);
      code = 1;
    } finally {
      await prisma?.$disconnect().catch(() => undefined);
    }
    process.exit(code);
  })();
}
