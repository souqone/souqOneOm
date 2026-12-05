import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { SearchSyncWorker } from './search-sync.worker';
import { SearchService, INDEXES, IndexName, buildVisibleWhere } from './search.service';
import { SEARCH_SYNC_BACKOFF_DELAY_MS, SEARCH_SYNC_JOB_ATTEMPTS } from './outbox-relay.service';
import { SearchDriftCheckService, DRIFT_ENQUEUE_CAP, DRIFT_STALE_SCAN_CAP, DRIFT_PAGE_SIZE } from './search-drift-check.service';
import { ENTITY_TYPES } from '../common/constants/entity-types.constants';

function job(data: Record<string, unknown>, attemptsMade = 0, attempts = SEARCH_SYNC_JOB_ATTEMPTS): Job {
  return { id: 1, data, attemptsMade, opts: { attempts } } as unknown as Job;
}

describe('D-445: search sync reliability', () => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  describe('(a) worker fails loudly so Bull retries', () => {
    it('DELETE: handleSync rejects when the strict remove rejects', async () => {
      const search = {
        removeDocumentOrThrow: jest.fn().mockRejectedValue(new Error('meili down')),
        indexDocumentOrThrow: jest.fn(),
      };
      const worker = new SearchSyncWorker({} as never, search as never);
      await expect(
        worker.handleSync(job({ entityType: ENTITY_TYPES.LISTING, entityId: 'l1', action: 'DELETE' })),
      ).rejects.toThrow('meili down');
    });

    it('UPSERT: handleSync rejects when the strict index rejects', async () => {
      const prisma = {
        listing: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'l1',
            sellerId: 'u1',
            hiddenByOwnerStatus: false,
            hiddenByModeration: false,
            images: [],
            createdAt: new Date(),
          }),
        },
        user: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      };
      const search = {
        removeDocumentOrThrow: jest.fn(),
        indexDocumentOrThrow: jest.fn().mockRejectedValue(new Error('meili down')),
      };
      const worker = new SearchSyncWorker(prisma as never, search as never);
      await expect(
        worker.handleSync(job({ entityType: ENTITY_TYPES.LISTING, entityId: 'l1', action: 'UPSERT' })),
      ).rejects.toThrow('meili down');
    });

    it('hidden row: handleSync rejects when the strict remove rejects', async () => {
      const prisma = {
        listing: {
          findUnique: jest.fn().mockResolvedValue({ id: 'l1', hiddenByOwnerStatus: true, hiddenByModeration: false }),
        },
      };
      const search = { removeDocumentOrThrow: jest.fn().mockRejectedValue(new Error('meili down')) };
      const worker = new SearchSyncWorker(prisma as never, search as never);
      await expect(
        worker.handleSync(job({ entityType: ENTITY_TYPES.LISTING, entityId: 'l1', action: 'UPSERT' })),
      ).rejects.toThrow('meili down');
    });

    it('logs SEARCH_SYNC_FAILED only after the last attempt, without the document body', () => {
      const worker = new SearchSyncWorker({} as never, {} as never);
      const data = { entityType: 'LISTING', entityId: 'l1', action: 'UPSERT' };
      worker.onFailed(job(data, 3), new Error('x'));
      expect(errorSpy).not.toHaveBeenCalled();
      worker.onFailed(job(data, SEARCH_SYNC_JOB_ATTEMPTS), new Error('boom'));
      expect(errorSpy).toHaveBeenCalledTimes(1);
      const line = errorSpy.mock.calls[0][0] as string;
      expect(line.startsWith('SEARCH_SYNC_FAILED ')).toBe(true);
      expect(line).toContain('entityType=LISTING');
      expect(line).toContain('entityId=l1');
      expect(line).toContain('action=UPSERT');
    });
  });

  describe('(b) retry policy covers about 10 minutes', () => {
    it('exponential backoff total is between 9 and 12 minutes', () => {
      let totalMs = 0;
      for (let retry = 1; retry < SEARCH_SYNC_JOB_ATTEMPTS; retry++) {
        totalMs += SEARCH_SYNC_BACKOFF_DELAY_MS * 2 ** (retry - 1);
      }
      expect(totalMs).toBe(635_000);
      expect(totalMs).toBeGreaterThanOrEqual(9 * 60_000);
      expect(totalMs).toBeLessThanOrEqual(12 * 60_000);
    });
  });

  describe('strict SearchService methods', () => {
    it('removeDocumentOrThrow resolves when Meili accepts a delete of an unknown id (enqueued task shape)', async () => {
      const enqueued = { taskUid: 7, indexUid: 'listings', status: 'enqueued', type: 'documentDeletion', enqueuedAt: '2026-12-05T00:00:00Z' };
      const index = { deleteDocument: jest.fn().mockResolvedValue(enqueued) };
      const service = new SearchService({ index: () => index } as never, {} as never);
      await expect(service.removeDocumentOrThrow(INDEXES.LISTINGS, 'missing-id')).resolves.toBeUndefined();
      expect(index.deleteDocument).toHaveBeenCalledWith('missing-id');
    });

    it('indexDocumentOrThrow rethrows', async () => {
      const index = { addDocuments: jest.fn().mockRejectedValue(new Error('down')) };
      const service = new SearchService({ index: () => index } as never, {} as never);
      await expect(service.indexDocumentOrThrow(INDEXES.LISTINGS, { id: 'x' })).rejects.toThrow('down');
    });

    it('strict methods are no-ops when Meili is disabled (null client)', async () => {
      const service = new SearchService(null as never, {} as never);
      await expect(service.indexDocumentOrThrow(INDEXES.LISTINGS, { id: 'x' })).resolves.toBeUndefined();
      await expect(service.removeDocumentOrThrow(INDEXES.LISTINGS, 'x')).resolves.toBeUndefined();
    });
  });

  describe('(d) fire-and-forget methods unchanged', () => {
    it('indexDocument and removeDocument still swallow errors', async () => {
      const index = {
        addDocuments: jest.fn().mockRejectedValue(new Error('down')),
        deleteDocument: jest.fn().mockRejectedValue(new Error('down')),
      };
      const service = new SearchService({ index: () => index } as never, {} as never);
      await expect(service.indexDocument(INDEXES.LISTINGS, { id: 'x' })).resolves.toBeUndefined();
      await expect(service.removeDocument(INDEXES.LISTINGS, 'x')).resolves.toBeUndefined();
    });
  });

  describe('buildVisibleWhere (shared with reindexAll)', () => {
    it('matches the reindexAll rules per index', () => {
      expect(buildVisibleWhere(INDEXES.LISTINGS)).toEqual({
        status: 'ACTIVE',
        hiddenByOwnerStatus: false,
        hiddenByModeration: false,
        seller: { status: 'ACTIVE' },
      });
      expect(buildVisibleWhere(INDEXES.JOBS)).not.toHaveProperty('hiddenByModeration');
      expect(buildVisibleWhere(INDEXES.JOBS)).not.toHaveProperty('deletedAt');
      expect(buildVisibleWhere(INDEXES.PARTS)).toMatchObject({ deletedAt: null, hiddenByModeration: false });
      expect(buildVisibleWhere(INDEXES.OPERATORS)).not.toHaveProperty('deletedAt');
    });
  });

  describe('(c) drift check: id compare + targeted heal (D-445b)', () => {
    type Ids = Partial<Record<IndexName, string[]>>;
    type Setup = {
      db: Ids;
      meili: Ids;
      waitStatus?: 'succeeded' | 'timeout';
      failIndex?: IndexName;
      meiliTotalOverride?: Partial<Record<IndexName, number>>;
    };

    function setup({ db, meili, waitStatus = 'succeeded', failIndex, meiliTotalOverride = {} }: Setup) {
      const meiliDocs: Record<string, string[]> = {};
      const dbRows: Record<string, string[]> = {};
      for (const index of Object.values(INDEXES)) {
        meiliDocs[index] = [...(meili[index] ?? [])];
        dbRows[index] = [...(db[index] ?? [])];
      }
      const delegateFor = (index: string) => ({
        findMany: jest.fn(async () => {
          if (index === failIndex) throw new Error(`db boom ${index}`);
          return dbRows[index].map((id) => ({ id }));
        }),
      });
      const prisma = {
        listing: delegateFor('listings'),
        sparePart: delegateFor('parts'),
        carService: delegateFor('services'),
        driverJob: delegateFor('jobs'),
        busListing: delegateFor('buses'),
        equipmentListing: delegateFor('equipment'),
        operatorListing: delegateFor('operators'),
        reindexAll: undefined,
      };
      const deleteDocuments = jest.fn((ids: string[]) => {
        for (const index of Object.keys(meiliDocs)) {
          meiliDocs[index] = meiliDocs[index].filter((id) => !ids.includes(id));
        }
        const p = Promise.resolve({ taskUid: 1 }) as Promise<unknown> & { waitTask: jest.Mock };
        p.waitTask = jest.fn(async () => {
          if (waitStatus === 'timeout') throw new Error('timeout of 60000ms has exceeded');
          return { status: 'succeeded' };
        });
        return p;
      });
      const client = {
        index: (name: string) => ({
          getDocuments: async ({ limit, offset }: { limit: number; offset: number }) => ({
            results: meiliDocs[name].slice(offset, offset + limit).map((id) => ({ id })),
            total: meiliTotalOverride[name as IndexName] ?? meiliDocs[name].length,
          }),
          deleteDocuments,
        }),
      };
      const store = new Map<string, unknown>();
      const redis = {
        isReady: () => true,
        setNX: jest.fn().mockResolvedValue(true),
        del: jest.fn(async (k: string) => void store.delete(k)),
        set: jest.fn(async (k: string, v: unknown) => void store.set(k, v)),
        get: jest.fn(async (k: string) => store.get(k) ?? null),
      };
      const queue = { addBulk: jest.fn().mockResolvedValue([]) };
      const service = new SearchDriftCheckService(client as never, prisma as never, redis as never, queue as never);
      return { service, deleteDocuments, redis, queue, store };
    }

    const warnLines = () => (Logger.prototype.warn as jest.Mock).mock.calls.map((c) => String(c[0]));
    const logLines = () => (Logger.prototype.log as jest.Mock).mock.calls.map((c) => String(c[0]));

    it('T1 equal counts but different ids: drift detected, stale deleted, one job for the missing id', async () => {
      const { service, deleteDocuments, queue } = setup({ db: { listings: ['a', 'b'] }, meili: { listings: ['a', 'stale-1'] } });
      const result = await service.runNightly();
      expect(result?.drifted).toEqual(['listings']);
      expect(deleteDocuments).toHaveBeenCalledWith(['stale-1']);
      expect(queue.addBulk).toHaveBeenCalledTimes(1);
      const jobs = queue.addBulk.mock.calls[0][0];
      expect(jobs).toHaveLength(1);
      expect(jobs[0]).toMatchObject({
        name: 'sync-entity',
        data: { entityId: 'b', entityType: 'LISTING', action: 'UPSERT' },
        opts: { attempts: SEARCH_SYNC_JOB_ATTEMPTS, backoff: { type: 'exponential', delay: SEARCH_SYNC_BACKOFF_DELAY_MS } },
      });
      expect(warnLines().some((l) => l.startsWith('SEARCH_INDEX_DRIFT index=listings missing=1 stale=1'))).toBe(true);
      expect(logLines().some((l) => l.startsWith('SEARCH_INDEX_DRIFT_HEAL_QUEUED index=listings missing=1 stale_removed=1'))).toBe(true);
    });

    it('T2 no drift: no delete, no enqueue', async () => {
      const { service, deleteDocuments, queue } = setup({ db: { listings: ['a', 'b'] }, meili: { listings: ['b', 'a'] } });
      const result = await service.runNightly();
      expect(result?.drifted).toEqual([]);
      expect(deleteDocuments).not.toHaveBeenCalled();
      expect(queue.addBulk).not.toHaveBeenCalled();
    });

    it('T3a missing only: enqueue only, no delete (entityType from the index map)', async () => {
      const { service, deleteDocuments, queue } = setup({ db: { parts: ['p1', 'p2'] }, meili: { parts: ['p1'] } });
      await service.runNightly();
      expect(deleteDocuments).not.toHaveBeenCalled();
      expect(queue.addBulk.mock.calls[0][0][0].data).toMatchObject({ entityId: 'p2', entityType: 'SPARE_PART' });
    });

    it('T3b stale only: delete only, no enqueue', async () => {
      const { service, deleteDocuments, queue } = setup({ db: { jobs: ['j1'] }, meili: { jobs: ['j1', 'old'] } });
      await service.runNightly();
      expect(deleteDocuments).toHaveBeenCalledWith(['old']);
      expect(queue.addBulk).not.toHaveBeenCalled();
    });

    it('T4 reindexAll is not called by the drift check', async () => {
      const reindexAll = jest.spyOn(SearchService.prototype, 'reindexAll');
      const { service } = setup({ db: { listings: ['a', 'b', 'c'] }, meili: { listings: ['x'] } });
      await service.runNightly();
      expect(reindexAll).not.toHaveBeenCalled();
      expect(Object.getOwnPropertyNames(SearchDriftCheckService.prototype)).not.toContain('reindexAll');
    });

    it('T5a enqueue cap logs once and enqueues at most the cap', async () => {
      const many = Array.from({ length: DRIFT_ENQUEUE_CAP + 5 }, (_, i) => `l${i}`);
      const extra = ['s1', 's2'];
      const { service, queue } = setup({ db: { listings: many, services: extra }, meili: {} });
      const result = await service.runNightly();
      const enqueued = queue.addBulk.mock.calls.reduce((n, c) => n + c[0].length, 0);
      expect(enqueued).toBe(DRIFT_ENQUEUE_CAP);
      expect(result?.enqueueCapHit).toBe(true);
      expect(warnLines().filter((l) => l.includes('enqueue cap')).length).toBe(1);
    });

    it('T5b scan cap logs once and does not enqueue unknown missing ids', async () => {
      const docs = Array.from({ length: DRIFT_STALE_SCAN_CAP }, (_, i) => `m${i}`);
      const { service, queue } = setup({
        db: { equipment: ['e-not-scanned'] },
        meili: { equipment: docs },
        meiliTotalOverride: { equipment: DRIFT_STALE_SCAN_CAP + DRIFT_PAGE_SIZE },
      });
      await service.runNightly();
      expect(warnLines().filter((l) => l.includes('scan cap')).length).toBe(1);
      expect(queue.addBulk).not.toHaveBeenCalled();
    });

    it('T6 task wait timeout is logged as unknown and the cron does not throw', async () => {
      const { service } = setup({ db: { buses: [] }, meili: { buses: ['gone'] }, waitStatus: 'timeout' });
      const result = await service.runNightly();
      expect(result?.indexes.find((i) => i.index === 'buses')?.deleteWait).toBe('unknown');
      expect(warnLines().some((l) => l.includes('is unknown'))).toBe(true);
    });

    it('T7 a failure in one index does not stop the others', async () => {
      const { service, queue } = setup({ db: { operators: ['o1'] }, meili: {}, failIndex: 'listings' });
      const result = await service.runNightly();
      expect(result?.indexes.find((i) => i.index === 'listings')?.error).toContain('db boom');
      expect(queue.addBulk.mock.calls[0][0][0].data).toMatchObject({ entityId: 'o1', entityType: 'OPERATOR_LISTING' });
    });

    it('logs RESOLVED on the next run when a drifted index is clean (Redis marker)', async () => {
      const { service, redis, store } = setup({ db: { listings: ['a'] }, meili: {} });
      await service.runNightly();
      expect(redis.set).toHaveBeenCalledWith('search-drift:last:listings', 1, 36 * 3600);
      expect(store.has('search-drift:last:listings')).toBe(true);
      // Simulate the worker having indexed it before the next night.
      const next = setup({ db: { listings: ['a'] }, meili: { listings: ['a'] } });
      next.store.set('search-drift:last:listings', 1);
      const result = await next.service.runNightly();
      expect(result?.resolved).toEqual(['listings']);
      expect(logLines().some((l) => l.startsWith('SEARCH_INDEX_DRIFT_RESOLVED index=listings'))).toBe(true);
    });

    it('disabled when the Meili client is null', async () => {
      const service = new SearchDriftCheckService(null, {} as never, {} as never, {} as never);
      await expect(service.runNightly()).resolves.toBeUndefined();
    });

    it('skips when another replica holds the lock', async () => {
      const { service, redis, queue } = setup({ db: { listings: ['a'] }, meili: {} });
      redis.setNX.mockResolvedValueOnce(false);
      const result = await service.runNightly();
      expect(result?.skippedDueToLock).toBe(true);
      expect(queue.addBulk).not.toHaveBeenCalled();
    });
  });
});
