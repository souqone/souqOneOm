import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { ENTITY_TYPES, EntityType } from '../common/constants/entity-types.constants';
import { MEILI_CLIENT } from './meili.provider';
import { INDEXES, IndexName, INDEX_TO_DELEGATE, buildVisibleWhere } from './search-visibility';
import { SEARCH_SYNC_BACKOFF_DELAY_MS, SEARCH_SYNC_JOB_ATTEMPTS } from './outbox-relay.service';

export const DRIFT_CHECK_LOCK_KEY = 'lock:search-drift-check';
export const DRIFT_CHECK_LOCK_TTL_SECONDS = 1800; // 30 minutes
/** Max Meilisearch documents scanned per index when listing ids. */
export const DRIFT_STALE_SCAN_CAP = 50_000;
export const DRIFT_PAGE_SIZE = 1000;
/** Max missing ids enqueued for re-sync per run (all indexes together). */
export const DRIFT_ENQUEUE_CAP = 1000;
/** Batch size for deleteDocuments calls. */
export const DRIFT_DELETE_BATCH = 1000;
/** Bounded wait for each Meilisearch delete task. */
export const DRIFT_TASK_WAIT_TIMEOUT_MS = 60_000;
/** Marker "this index drifted in the last run", used to log RESOLVED on the next run. */
export const DRIFT_MARKER_PREFIX = 'search-drift:last:';
export const DRIFT_MARKER_TTL_SECONDS = 36 * 3600;
const LOG_ID_SAMPLE = 10;

/** Index → entityType consumed by SearchSyncWorker ('sync-entity' job, action 'UPSERT'). */
export const INDEX_TO_ENTITY_TYPE: Record<IndexName, EntityType> = {
  listings: ENTITY_TYPES.LISTING,
  parts: ENTITY_TYPES.SPARE_PART,
  services: ENTITY_TYPES.CAR_SERVICE,
  jobs: ENTITY_TYPES.JOB,
  buses: ENTITY_TYPES.BUS_LISTING,
  equipment: ENTITY_TYPES.EQUIPMENT_LISTING,
  operators: ENTITY_TYPES.OPERATOR_LISTING,
};

export interface IndexDrift {
  index: IndexName;
  dbCount: number;
  meiliCount: number;
  missing: number;
  stale: number;
  enqueued: number;
  /** Ids whose delete task ended `succeeded`. */
  staleRemoved: number;
  /** Ids sent for delete whose outcome is unknown (timeout, non-succeeded status, no waitTask). */
  staleDeleteUnknown: number;
  deleteWait: 'none' | 'succeeded' | 'unknown';
  error?: string;
}

export interface DriftCheckResult {
  indexes: IndexDrift[];
  drifted: IndexName[];
  resolved: IndexName[];
  enqueueCapHit: boolean;
  skippedDueToLock?: boolean;
}

type IdDelegate = {
  findMany(args: { where: Record<string, unknown>; select: { id: true } }): Promise<{ id: string }[]>;
};

/** meilisearch 0.57: write methods return an EnqueuedTaskPromise with `.waitTask(opts)`. */
type WaitableTask = Promise<unknown> & {
  waitTask?: (opts?: { timeout?: number; interval?: number }) => Promise<{ status?: string }>;
};

type MeiliIndexLike = {
  getDocuments(params: { fields: string[]; limit: number; offset: number }): Promise<{
    results: { id: string | number }[];
    total: number;
  }>;
  deleteDocuments(ids: string[]): WaitableTask;
};

type MeiliClientLike = { index(name: string): MeiliIndexLike };

/**
 * Nightly check: compares visible DB ids with Meilisearch ids per index.
 * Stale ids are deleted (bounded wait on the Meili task); missing ids are
 * enqueued as 'sync-entity' jobs so SearchSyncWorker builds the documents.
 * Never calls reindexAll. Disabled when the Meilisearch client is null.
 */
@Injectable()
export class SearchDriftCheckService {
  private readonly logger = new Logger(SearchDriftCheckService.name);
  taskWaitTimeoutMs = DRIFT_TASK_WAIT_TIMEOUT_MS;

  constructor(
    @Inject(MEILI_CLIENT) private readonly meili: MeiliClientLike | null,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    @InjectQueue('search-sync') private readonly searchSyncQueue: Queue,
  ) {}

  @Cron('0 3 * * *', { name: 'search-drift-check', timeZone: 'Africa/Cairo' })
  async runNightly(): Promise<DriftCheckResult | undefined> {
    if (!this.meili) return undefined;

    let lockAcquired = false;
    if (this.redis.isReady()) {
      lockAcquired = await this.redis.setNX(DRIFT_CHECK_LOCK_KEY, 'locked', DRIFT_CHECK_LOCK_TTL_SECONDS);
      if (!lockAcquired) {
        this.logger.debug('Search drift check: another replica holds the lock, skipping');
        return { indexes: [], drifted: [], resolved: [], enqueueCapHit: false, skippedDueToLock: true };
      }
    } else {
      this.logger.warn('Search drift check: Redis not ready, running without lock and skipping RESOLVED markers');
    }

    try {
      return await this.checkAndHeal();
    } catch (err) {
      this.logger.error(`Search drift check failed: ${(err as Error).message}`);
      return undefined;
    } finally {
      if (lockAcquired) {
        await this.redis.del(DRIFT_CHECK_LOCK_KEY).catch(() => undefined);
      }
    }
  }

  async checkAndHeal(): Promise<DriftCheckResult> {
    const result: DriftCheckResult = { indexes: [], drifted: [], resolved: [], enqueueCapHit: false };
    let enqueueBudget = DRIFT_ENQUEUE_CAP;

    for (const index of Object.values(INDEXES)) {
      const entry: IndexDrift = {
        index,
        dbCount: 0,
        meiliCount: 0,
        missing: 0,
        stale: 0,
        enqueued: 0,
        staleRemoved: 0,
        staleDeleteUnknown: 0,
        deleteWait: 'none',
      };
      result.indexes.push(entry);
      try {
        const { missing, stale } = await this.diffIds(index, entry);
        entry.missing = missing.length;
        entry.stale = stale.length;

        if (missing.length === 0 && stale.length === 0) {
          await this.logResolvedIfMarked(index, entry, result);
          continue;
        }

        result.drifted.push(index);
        this.logger.warn(
          `SEARCH_INDEX_DRIFT index=${index} missing=${missing.length} stale=${stale.length} ` +
            `dbCount=${entry.dbCount} meiliCount=${entry.meiliCount} ` +
            `missingIds=${missing.slice(0, LOG_ID_SAMPLE).join(',')} staleIds=${stale.slice(0, LOG_ID_SAMPLE).join(',')}`,
        );
        await this.setMarker(index);

        if (stale.length > 0) {
          await this.deleteStale(index, stale, entry);
        }

        if (missing.length > 0) {
          const toEnqueue = missing.slice(0, enqueueBudget);
          if (toEnqueue.length < missing.length && !result.enqueueCapHit) {
            result.enqueueCapHit = true;
            this.logger.warn(`Search drift heal: enqueue cap ${DRIFT_ENQUEUE_CAP} reached at ${index}`);
          }
          if (toEnqueue.length > 0) {
            await this.enqueueMissing(index, toEnqueue);
            enqueueBudget -= toEnqueue.length;
            entry.enqueued = toEnqueue.length;
          }
        }

        this.logger.log(
          `SEARCH_INDEX_DRIFT_HEAL_QUEUED index=${index} missing=${entry.enqueued} stale_removed=${entry.staleRemoved} stale_delete_unknown=${entry.staleDeleteUnknown}`,
        );
      } catch (err) {
        entry.error = (err as Error).message;
        this.logger.error(`Search drift check failed for ${index}: ${entry.error}`);
      }
    }
    return result;
  }

  private async diffIds(index: IndexName, entry: IndexDrift): Promise<{ missing: string[]; stale: string[] }> {
    const delegate = (this.prisma as unknown as Record<string, IdDelegate>)[INDEX_TO_DELEGATE[index]];
    const visible = await delegate.findMany({ where: buildVisibleWhere(index), select: { id: true } });
    const visibleIds = new Set(visible.map((r) => r.id));
    entry.dbCount = visibleIds.size;

    const meiliIds = new Set<string>();
    const meiliIndex = this.meili!.index(index);
    let offset = 0;
    let total = 0;
    while (offset < DRIFT_STALE_SCAN_CAP) {
      const page = await meiliIndex.getDocuments({ fields: ['id'], limit: DRIFT_PAGE_SIZE, offset });
      total = page.total;
      for (const doc of page.results) meiliIds.add(String(doc.id));
      offset += page.results.length;
      if (page.results.length < DRIFT_PAGE_SIZE || offset >= page.total) break;
    }
    entry.meiliCount = total;
    const capHit = offset >= DRIFT_STALE_SCAN_CAP && total > offset;
    if (capHit) {
      this.logger.warn(`Search drift check: scan cap ${DRIFT_STALE_SCAN_CAP} reached for ${index}`);
    }

    const stale = [...meiliIds].filter((id) => !visibleIds.has(id));
    // A capped scan cannot tell which ids are missing: do not enqueue false positives.
    const missing = capHit ? [] : [...visibleIds].filter((id) => !meiliIds.has(id));
    return { missing, stale };
  }

  /**
   * Deletes in batches and waits (bounded) for each Meili task. Right before each
   * batch, the DB is re-checked with the same visibility rule: ids that became
   * visible since the snapshot (indexed meanwhile) are skipped, not deleted.
   * Re-check and delete errors are rethrown (nothing deleted for that batch).
   * Counts only ids whose delete task ended `succeeded` as removed.
   */
  private async deleteStale(index: IndexName, stale: string[], entry: IndexDrift): Promise<void> {
    const meiliIndex = this.meili!.index(index);
    const delegate = (this.prisma as unknown as Record<string, IdDelegate>)[INDEX_TO_DELEGATE[index]];
    const skipped: string[] = [];
    try {
      for (let i = 0; i < stale.length; i += DRIFT_DELETE_BATCH) {
        const batch = stale.slice(i, i + DRIFT_DELETE_BATCH);
        const nowVisible = await delegate.findMany({
          where: { ...buildVisibleWhere(index), id: { in: batch } },
          select: { id: true },
        });
        const nowVisibleIds = new Set(nowVisible.map((r) => r.id));
        const toDelete = batch.filter((id) => !nowVisibleIds.has(id));
        skipped.push(...batch.filter((id) => nowVisibleIds.has(id)));
        if (toDelete.length === 0) continue;

        const task = meiliIndex.deleteDocuments(toDelete);
        let succeeded = false;
        if (typeof task.waitTask !== 'function') {
          await task;
        } else {
          try {
            const done = await task.waitTask({ timeout: this.taskWaitTimeoutMs });
            succeeded = done?.status === 'succeeded';
            if (!succeeded) {
              this.logger.warn(`Search drift heal: delete task for ${index} ended with status=${done?.status}`);
            }
          } catch (err) {
            this.logger.warn(`Search drift heal: delete task wait for ${index} is unknown (${(err as Error).message})`);
          }
        }
        if (succeeded) {
          entry.staleRemoved += toDelete.length;
          if (entry.deleteWait === 'none') entry.deleteWait = 'succeeded';
        } else {
          entry.staleDeleteUnknown += toDelete.length;
          entry.deleteWait = 'unknown';
        }
      }
    } finally {
      if (skipped.length > 0) {
        this.logger.warn(
          `SEARCH_INDEX_DRIFT_STALE_SKIPPED_RACE index=${index} skipped=${skipped.length} sample=${skipped.slice(0, LOG_ID_SAMPLE).join(',')}`,
        );
      }
    }
  }

  private async enqueueMissing(index: IndexName, ids: string[]): Promise<void> {
    const entityType = INDEX_TO_ENTITY_TYPE[index];
    await this.searchSyncQueue.addBulk(
      ids.map((entityId) => ({
        name: 'sync-entity',
        data: { entityId, entityType, action: 'UPSERT', source: 'drift-check' },
        opts: {
          attempts: SEARCH_SYNC_JOB_ATTEMPTS,
          backoff: { type: 'exponential', delay: SEARCH_SYNC_BACKOFF_DELAY_MS },
          removeOnComplete: true,
        },
      })),
    );
  }

  private async setMarker(index: IndexName): Promise<void> {
    if (!this.redis.isReady()) return;
    await this.redis.set(`${DRIFT_MARKER_PREFIX}${index}`, 1, DRIFT_MARKER_TTL_SECONDS);
  }

  private async logResolvedIfMarked(index: IndexName, entry: IndexDrift, result: DriftCheckResult): Promise<void> {
    if (!this.redis.isReady()) return;
    const key = `${DRIFT_MARKER_PREFIX}${index}`;
    const marker = await this.redis.get<number>(key);
    if (!marker) return;
    result.resolved.push(index);
    this.logger.log(`SEARCH_INDEX_DRIFT_RESOLVED index=${index} dbCount=${entry.dbCount} meiliCount=${entry.meiliCount}`);
    await this.redis.del(key).catch(() => undefined);
  }
}
