import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { SearchSyncWorker } from './search-sync.worker';
import { SearchService, INDEXES, IndexName } from './search.service';
import { buildVisibleWhere } from './search-visibility';
import {
  SEARCH_SYNC_DELAYED_ATTEMPT,
  SEARCH_SYNC_JOB_ATTEMPTS,
  SEARCH_SYNC_JOB_OPTIONS,
  SEARCH_SYNC_QUEUE_SETTINGS,
  searchSyncRetryDelay,
} from './search.constants';
import { SearchDriftCheckService, DRIFT_ENQUEUE_CAP, DRIFT_STALE_SCAN_CAP, DRIFT_PAGE_SIZE, DRIFT_DELETE_BATCH } from './search-drift-check.service';
import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { createMockPrisma, createTypedMock } from '../../test/helpers/mock-factory';
import { PrismaService } from '../prisma/prisma.service';
import { OperatorLiveService } from '../operators/operator-live.service';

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
      const deletedRow = createMockPrisma<PrismaService>({ listing: { findUnique: async () => null } });
      const search = createTypedMock<SearchService>({
        removeDocumentOrThrow: async () => {
          throw new Error('meili down');
        },
      });
      const worker = new SearchSyncWorker(deletedRow, search);
      await expect(
        worker.handleSync(job({ entityType: ENTITY_TYPES.LISTING, entityId: 'l1', action: 'DELETE' })),
      ).rejects.toThrow('meili down');
    });

    it('UPSERT: handleSync rejects when the strict index rejects', async () => {
      const prisma = {
        listing: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'l1',
            status: 'ACTIVE',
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

    it('logs a late sync once and a given-up sync once, without the document body', () => {
      const worker = new SearchSyncWorker({} as never, {} as never);
      const data = { entityType: 'LISTING', entityId: 'l1', action: 'UPSERT' };
      worker.onFailed(job(data, SEARCH_SYNC_DELAYED_ATTEMPT - 1), new Error('x'));
      expect(errorSpy).not.toHaveBeenCalled();
      worker.onFailed(job(data, SEARCH_SYNC_DELAYED_ATTEMPT), new Error('x'));
      worker.onFailed(job(data, SEARCH_SYNC_DELAYED_ATTEMPT + 1), new Error('x'));
      expect(errorSpy.mock.calls.map(([line]) => String(line).split(' ')[0])).toEqual(['SEARCH_SYNC_DELAYED']);
      errorSpy.mockClear();
      worker.onFailed(job(data, SEARCH_SYNC_JOB_ATTEMPTS), new Error('boom'));
      expect(errorSpy).toHaveBeenCalledTimes(1);
      const line = errorSpy.mock.calls[0][0] as string;
      expect(line.startsWith('SEARCH_SYNC_FAILED ')).toBe(true);
      expect(line).toContain('entityType=LISTING');
      expect(line).toContain('entityId=l1');
      expect(line).toContain('action=UPSERT');
    });
  });

  describe('(b) retry policy outlasts a Meilisearch outage', () => {
    it('waits 5 s, doubles, and never waits more than a minute', () => {
      const delays = [1, 2, 3, 4, 5, 6, SEARCH_SYNC_JOB_ATTEMPTS].map(searchSyncRetryDelay);
      expect(delays).toEqual([5_000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000]);
    });

    it('keeps retrying for about a day, until the nightly check has run', () => {
      let totalMs = 0;
      for (let retry = 1; retry < SEARCH_SYNC_JOB_ATTEMPTS; retry++) totalMs += searchSyncRetryDelay(retry);
      expect(totalMs / 3_600_000).toBeCloseTo(24, 0);
    });

    it('every job names a backoff the queue knows', () => {
      expect(Object.keys(SEARCH_SYNC_QUEUE_SETTINGS.backoffStrategies)).toContain(SEARCH_SYNC_JOB_OPTIONS.backoff.type);
    });
  });

  describe('strict SearchService methods', () => {
    it('removeDocumentOrThrow resolves when Meili accepts a delete of an unknown id (enqueued task shape)', async () => {
      const enqueued = { taskUid: 7, indexUid: 'listings', status: 'enqueued', type: 'documentDeletion', enqueuedAt: '2026-12-05T00:00:00Z' };
      const index = { deleteDocument: jest.fn().mockResolvedValue(enqueued) };
      const service = new SearchService({ index: () => index } as never, {} as never, {} as never, createTypedMock<OperatorLiveService>());
      await expect(service.removeDocumentOrThrow(INDEXES.LISTINGS, 'missing-id')).resolves.toBeUndefined();
      expect(index.deleteDocument).toHaveBeenCalledWith('missing-id');
    });

    it('indexDocumentOrThrow rethrows', async () => {
      const index = { addDocuments: jest.fn().mockRejectedValue(new Error('down')) };
      const service = new SearchService({ index: () => index } as never, {} as never, {} as never, createTypedMock<OperatorLiveService>());
      await expect(service.indexDocumentOrThrow(INDEXES.LISTINGS, { id: 'x' })).rejects.toThrow('down');
    });

    it('strict methods are no-ops when Meili is disabled (null client)', async () => {
      const service = new SearchService(null as never, {} as never, {} as never, createTypedMock<OperatorLiveService>());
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
      const service = new SearchService({ index: () => index } as never, {} as never, {} as never, createTypedMock<OperatorLiveService>());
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
      waitStatus?: 'succeeded' | 'timeout' | 'failed';
      failIndex?: IndexName;
      meiliTotalOverride?: Partial<Record<IndexName, number>>;
      /** Ids that become visible between the snapshot and the delete re-check. */
      recheckVisible?: string[];
      recheckFailIndex?: IndexName;
    };

    function setup({
      db,
      meili,
      waitStatus = 'succeeded',
      failIndex,
      meiliTotalOverride = {},
      recheckVisible = [],
      recheckFailIndex,
    }: Setup) {
      const calls: string[] = [];
      const meiliDocs: Record<string, string[]> = {};
      const dbRows: Record<string, string[]> = {};
      for (const index of Object.values(INDEXES)) {
        meiliDocs[index] = [...(meili[index] ?? [])];
        dbRows[index] = [...(db[index] ?? [])];
      }
      const delegateFor = (index: string) => ({
        findMany: jest.fn(async (args: { where: { id?: { in: string[] } } }) => {
          if (index === failIndex) throw new Error(`db boom ${index}`);
          const inIds = args.where.id?.in;
          if (!inIds) return dbRows[index].map((id) => ({ id }));
          calls.push(`recheck:${index}:${inIds.length}`);
          if (index === recheckFailIndex) throw new Error(`recheck boom ${index}`);
          return inIds.filter((id) => recheckVisible.includes(id) || dbRows[index].includes(id)).map((id) => ({ id }));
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
        calls.push(`delete:${ids.length}`);
        for (const index of Object.keys(meiliDocs)) {
          meiliDocs[index] = meiliDocs[index].filter((id) => !ids.includes(id));
        }
        const p = Promise.resolve({ taskUid: 1 }) as Promise<unknown> & { waitTask: jest.Mock };
        p.waitTask = jest.fn(async () => {
          if (waitStatus === 'timeout') throw new Error('timeout of 60000ms has exceeded');
          if (waitStatus === 'failed') return { status: 'failed' };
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
      return { service, deleteDocuments, redis, queue, store, prisma, calls };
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
        opts: SEARCH_SYNC_JOB_OPTIONS,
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


    describe('D-445c stale race guard', () => {
      it('T-race: id visible on the re-check is not deleted, skip logged, truly stale ids deleted', async () => {
        const { service, deleteDocuments, prisma } = setup({
          db: { listings: ['a'] },
          meili: { listings: ['a', 'new-1', 'old-1'] },
          recheckVisible: ['new-1'],
        });
        const result = await service.runNightly();
        expect(deleteDocuments).toHaveBeenCalledTimes(1);
        expect(deleteDocuments).toHaveBeenCalledWith(['old-1']);
        expect(prisma.listing.findMany).toHaveBeenCalledWith({
          where: { ...buildVisibleWhere(INDEXES.LISTINGS), id: { in: ['new-1', 'old-1'] } },
          select: { id: true },
        });
        expect(warnLines()).toContain('SEARCH_INDEX_DRIFT_STALE_SKIPPED_RACE index=listings skipped=1 sample=new-1');
        expect(result?.indexes.find((i) => i.index === 'listings')?.staleRemoved).toBe(1);
      });

      it('T-race-all: every id of the batch became visible, deleteDocuments not called', async () => {
        const { service, deleteDocuments } = setup({
          db: { parts: [] },
          meili: { parts: ['n1', 'n2'] },
          recheckVisible: ['n1', 'n2'],
        });
        const result = await service.runNightly();
        expect(deleteDocuments).not.toHaveBeenCalled();
        const parts = result?.indexes.find((i) => i.index === 'parts');
        expect(parts?.staleRemoved).toBe(0);
        expect(parts?.deleteWait).toBe('none');
      });

      it('T-recheck-error: nothing deleted for that index, error recorded, next index still runs', async () => {
        const { service, deleteDocuments, queue } = setup({
          db: { services: ['s1'] },
          meili: { listings: ['gone'] },
          recheckFailIndex: 'listings',
        });
        const result = await service.runNightly();
        expect(deleteDocuments).not.toHaveBeenCalled();
        expect(result?.indexes.find((i) => i.index === 'listings')?.error).toContain('recheck boom');
        expect(queue.addBulk.mock.calls[0][0][0].data).toMatchObject({ entityId: 's1', entityType: 'CAR_SERVICE' });
      });

      it('T-count-succeeded: staleRemoved = deleted, staleDeleteUnknown = 0', async () => {
        const { service } = setup({ db: {}, meili: { jobs: ['x1', 'x2'] } });
        const result = await service.runNightly();
        const jobs = result?.indexes.find((i) => i.index === 'jobs');
        expect(jobs?.staleRemoved).toBe(2);
        expect(jobs?.staleDeleteUnknown).toBe(0);
        expect(logLines()).toContain('SEARCH_INDEX_DRIFT_HEAL_QUEUED index=jobs missing=0 stale_removed=2 stale_delete_unknown=0');
      });

      it.each(['timeout', 'failed'] as const)('T-count-unknown (%s): staleRemoved = 0, staleDeleteUnknown = requested', async (waitStatus) => {
        const { service } = setup({ db: {}, meili: { buses: ['b1', 'b2', 'b3'] }, waitStatus });
        const result = await service.runNightly();
        const buses = result?.indexes.find((i) => i.index === 'buses');
        expect(buses?.staleRemoved).toBe(0);
        expect(buses?.staleDeleteUnknown).toBe(3);
        expect(logLines()).toContain('SEARCH_INDEX_DRIFT_HEAL_QUEUED index=buses missing=0 stale_removed=0 stale_delete_unknown=3');
      });

      it('T-batching: one re-check per batch, right before that batch delete', async () => {
        const stale = Array.from({ length: DRIFT_DELETE_BATCH + 3 }, (_, i) => `st${i}`);
        const { service, calls } = setup({ db: {}, meili: { equipment: stale } });
        await service.runNightly();
        expect(calls).toEqual([
          `recheck:equipment:${DRIFT_DELETE_BATCH}`,
          `delete:${DRIFT_DELETE_BATCH}`,
          'recheck:equipment:3',
          'delete:3',
        ]);
      });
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
