import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { SearchSyncWorker } from './search-sync.worker';
import { SearchService, INDEXES, IndexName, buildVisibleWhere } from './search.service';
import { SEARCH_SYNC_BACKOFF_DELAY_MS, SEARCH_SYNC_JOB_ATTEMPTS } from './outbox-relay.service';
import { SearchDriftCheckService } from './search-drift-check.service';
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

  describe('(c) drift check', () => {
    type Setup = { db: Partial<Record<IndexName, string[]>>; meili: Partial<Record<IndexName, string[]>>; reindexFails?: boolean };

    function setup({ db, meili, reindexFails }: Setup) {
      const meiliDocs: Record<string, string[]> = {};
      const dbRows: Record<string, string[]> = {};
      for (const index of Object.values(INDEXES)) {
        meiliDocs[index] = [...(meili[index] ?? [])];
        dbRows[index] = [...(db[index] ?? [])];
      }
      const delegateFor = (index: string) => ({
        count: jest.fn(async () => dbRows[index].length),
        findMany: jest.fn(async () => dbRows[index].map((id) => ({ id }))),
      });
      const prisma = {
        listing: delegateFor('listings'),
        sparePart: delegateFor('parts'),
        carService: delegateFor('services'),
        driverJob: delegateFor('jobs'),
        busListing: delegateFor('buses'),
        equipmentListing: delegateFor('equipment'),
        operatorListing: delegateFor('operators'),
      };
      const deleteDocuments = jest.fn(async (ids: string[]) => {
        for (const index of Object.keys(meiliDocs)) {
          meiliDocs[index] = meiliDocs[index].filter((id) => !ids.includes(id));
        }
      });
      const client = {
        index: (name: string) => ({
          getStats: async () => ({ numberOfDocuments: meiliDocs[name].length }),
          getDocuments: async ({ limit, offset }: { limit: number; offset: number }) => ({
            results: meiliDocs[name].slice(offset, offset + limit).map((id) => ({ id })),
            total: meiliDocs[name].length,
          }),
          deleteDocuments,
        }),
      };
      const reindexAll = jest.fn(async () => {
        if (reindexFails) throw new Error('reindex boom');
        for (const index of Object.keys(dbRows)) {
          for (const id of dbRows[index]) if (!meiliDocs[index].includes(id)) meiliDocs[index].push(id);
        }
        return { message: 'ok', counts: {} };
      });
      const redis = { isReady: () => true, setNX: jest.fn().mockResolvedValue(true), del: jest.fn().mockResolvedValue(undefined) };
      const service = new SearchDriftCheckService(client as never, prisma as never, { reindexAll } as never, redis as never);
      service.recountDelayMs = 0;
      return { service, reindexAll, deleteDocuments, redis };
    }

    it('equal counts: no heal', async () => {
      const { service, reindexAll, deleteDocuments } = setup({ db: { listings: ['a', 'b'] }, meili: { listings: ['a', 'b'] } });
      const result = await service.runNightly();
      expect(result?.drifted).toEqual([]);
      expect(result?.healed).toBe(false);
      expect(reindexAll).not.toHaveBeenCalled();
      expect(deleteDocuments).not.toHaveBeenCalled();
    });

    it('DB 5 vs Meili 3: heal called once and drift resolved', async () => {
      const { service, reindexAll } = setup({
        db: { listings: ['a', 'b', 'c', 'd', 'e'] },
        meili: { listings: ['a', 'b', 'c'] },
      });
      const result = await service.runNightly();
      expect(result?.drifted).toEqual(['listings']);
      expect(reindexAll).toHaveBeenCalledTimes(1);
      expect(result?.remaining).toEqual([]);
    });

    it('stale id in Meili is removed', async () => {
      const { service, deleteDocuments } = setup({ db: { parts: ['p1'] }, meili: { parts: ['p1', 'stale-1'] } });
      const result = await service.runNightly();
      expect(deleteDocuments).toHaveBeenCalledWith(['stale-1']);
      expect(result?.staleRemoved).toBe(1);
      expect(result?.remaining).toEqual([]);
    });

    it('heal failure does not crash the cron and the lock is released', async () => {
      const { service, redis } = setup({ db: { listings: ['a'] }, meili: { listings: [] }, reindexFails: true });
      await expect(service.runNightly()).resolves.toBeDefined();
      expect(redis.del).toHaveBeenCalled();
    });

    it('disabled when the Meili client is null', async () => {
      const service = new SearchDriftCheckService(null, {} as never, {} as never, {} as never);
      await expect(service.runNightly()).resolves.toBeUndefined();
    });

    it('skips when another replica holds the lock', async () => {
      const { service, redis, reindexAll } = setup({ db: {}, meili: {} });
      redis.setNX.mockResolvedValueOnce(false);
      const result = await service.runNightly();
      expect(result?.skippedDueToLock).toBe(true);
      expect(reindexAll).not.toHaveBeenCalled();
    });
  });
});
