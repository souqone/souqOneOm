import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { MEILI_CLIENT } from './meili.provider';
import {
  SearchService,
  INDEXES,
  IndexName,
  INDEX_TO_DELEGATE,
  buildVisibleWhere,
} from './search.service';

export const DRIFT_CHECK_LOCK_KEY = 'lock:search-drift-check';
export const DRIFT_CHECK_LOCK_TTL_SECONDS = 1800; // 30 minutes
/** Max Meilisearch documents scanned per index when looking for stale ids. */
export const DRIFT_STALE_SCAN_CAP = 50_000;
export const DRIFT_PAGE_SIZE = 1000;
/** Meilisearch writes are async tasks: wait before re-counting. */
export const DRIFT_RECOUNT_DELAY_MS = 5_000;

export interface IndexCount {
  index: IndexName;
  dbCount: number;
  meiliCount: number;
}

export interface DriftCheckResult {
  counts: IndexCount[];
  drifted: IndexName[];
  healed: boolean;
  staleRemoved: number;
  remaining: IndexName[];
  skippedDueToLock?: boolean;
}

type CountDelegate = {
  count(args: { where: Record<string, unknown> }): Promise<number>;
  findMany(args: { where: Record<string, unknown>; select: { id: true } }): Promise<{ id: string }[]>;
};

type MeiliIndexLike = {
  getStats(): Promise<{ numberOfDocuments: number }>;
  getDocuments(params: { fields: string[]; limit: number; offset: number }): Promise<{
    results: { id: string | number }[];
    total: number;
  }>;
  deleteDocuments(ids: string[]): Promise<unknown>;
};

type MeiliClientLike = { index(name: string): MeiliIndexLike };

/**
 * Nightly check: compares visible DB rows with Meilisearch documents per index,
 * then heals once (idempotent reindexAll + removal of stale ids) and re-counts.
 * Disabled when the Meilisearch client is null.
 */
@Injectable()
export class SearchDriftCheckService {
  private readonly logger = new Logger(SearchDriftCheckService.name);
  recountDelayMs = DRIFT_RECOUNT_DELAY_MS;

  constructor(
    @Inject(MEILI_CLIENT) private readonly meili: MeiliClientLike | null,
    private readonly prisma: PrismaService,
    private readonly searchService: SearchService,
    private readonly redis: RedisService,
  ) {}

  @Cron('0 3 * * *', { name: 'search-drift-check', timeZone: 'Africa/Cairo' })
  async runNightly(): Promise<DriftCheckResult | undefined> {
    if (!this.meili) return undefined;

    let lockAcquired = false;
    if (this.redis.isReady()) {
      lockAcquired = await this.redis.setNX(DRIFT_CHECK_LOCK_KEY, 'locked', DRIFT_CHECK_LOCK_TTL_SECONDS);
      if (!lockAcquired) {
        this.logger.debug('Search drift check: another replica holds the lock, skipping');
        return { counts: [], drifted: [], healed: false, staleRemoved: 0, remaining: [], skippedDueToLock: true };
      }
    } else {
      this.logger.warn('Search drift check: Redis not ready, running without lock (heal is idempotent)');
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
    const counts = await this.countAll();
    const drifted = counts.filter((c) => c.dbCount !== c.meiliCount).map((c) => c.index);
    if (drifted.length === 0) {
      return { counts, drifted, healed: false, staleRemoved: 0, remaining: [] };
    }

    for (const c of counts.filter((x) => drifted.includes(x.index))) {
      this.logger.warn(`SEARCH_INDEX_DRIFT index=${c.index} dbCount=${c.dbCount} meiliCount=${c.meiliCount}`);
    }

    // Heal once per run.
    try {
      await this.searchService.reindexAll();
    } catch (err) {
      this.logger.error(`Search drift heal: reindexAll failed: ${(err as Error).message}`);
    }

    let staleRemoved = 0;
    for (const index of drifted) {
      try {
        staleRemoved += await this.removeStale(index);
      } catch (err) {
        this.logger.error(`Search drift heal: stale removal failed for ${index}: ${(err as Error).message}`);
      }
    }

    if (this.recountDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.recountDelayMs));
    }

    const after = await this.countAll();
    const remaining = after.filter((c) => c.dbCount !== c.meiliCount).map((c) => c.index);
    for (const c of after.filter((x) => drifted.includes(x.index))) {
      const tag = c.dbCount === c.meiliCount ? 'SEARCH_INDEX_DRIFT_RESOLVED' : 'SEARCH_INDEX_DRIFT_REMAINS';
      this.logger.log(`${tag} index=${c.index} dbCount=${c.dbCount} meiliCount=${c.meiliCount}`);
    }

    return { counts, drifted, healed: true, staleRemoved, remaining };
  }

  private delegate(index: IndexName): CountDelegate {
    return (this.prisma as unknown as Record<string, CountDelegate>)[INDEX_TO_DELEGATE[index]];
  }

  private async countAll(): Promise<IndexCount[]> {
    const result: IndexCount[] = [];
    for (const index of Object.values(INDEXES)) {
      const dbCount = await this.delegate(index).count({ where: buildVisibleWhere(index) });
      const stats = await this.meili!.index(index).getStats();
      result.push({ index, dbCount, meiliCount: stats.numberOfDocuments });
    }
    return result;
  }

  /** Deletes Meilisearch ids that are not in the visible DB set. Returns how many were removed. */
  private async removeStale(index: IndexName): Promise<number> {
    const visible = await this.delegate(index).findMany({ where: buildVisibleWhere(index), select: { id: true } });
    const visibleIds = new Set(visible.map((r) => r.id));
    const meiliIndex = this.meili!.index(index);

    const stale: string[] = [];
    let offset = 0;
    while (offset < DRIFT_STALE_SCAN_CAP) {
      const page = await meiliIndex.getDocuments({ fields: ['id'], limit: DRIFT_PAGE_SIZE, offset });
      for (const doc of page.results) {
        const id = String(doc.id);
        if (!visibleIds.has(id)) stale.push(id);
      }
      offset += page.results.length;
      if (page.results.length < DRIFT_PAGE_SIZE || offset >= page.total) break;
    }
    if (offset >= DRIFT_STALE_SCAN_CAP) {
      this.logger.warn(`Search drift heal: scan cap ${DRIFT_STALE_SCAN_CAP} reached for ${index}`);
    }

    if (stale.length > 0) {
      await meiliIndex.deleteDocuments(stale);
    }
    return stale.length;
  }
}
