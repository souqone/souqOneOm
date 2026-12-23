import { createTypedMock } from '../../test/helpers/mock-factory';
import { IndexDrift, SearchDriftCheckService } from './search-drift-check.service';
import { SearchReindexService } from './search-reindex.service';
import { SearchService } from './search.service';

const CLEAN: IndexDrift = {
  index: 'parts',
  dbCount: 2,
  meiliCount: 2,
  missing: 0,
  stale: 0,
  enqueued: 0,
  staleRemoved: 0,
  staleDeleteUnknown: 0,
  deleteWait: 'none',
};

function reindexWith(indexes: IndexDrift[]) {
  const steps: string[] = [];
  const search = createTypedMock<SearchService>({
    configureIndexes: async () => {
      steps.push('settings');
    },
    reindexAll: async () => {
      steps.push('write');
      return { message: 'Reindex complete', counts: { parts: 2 } };
    },
  });
  const driftCheck = createTypedMock<SearchDriftCheckService>({
    checkAndHeal: async () => {
      steps.push('remove stale');
      return { indexes, drifted: [], resolved: [], enqueueCapHit: false };
    },
  });
  return { steps, service: new SearchReindexService(search, driftCheck) };
}

describe('SearchReindexService', () => {
  it('sends the settings, writes the visible listings, then removes the stale ones and counts them', async () => {
    const { service, steps } = reindexWith([
      { ...CLEAN, staleRemoved: 3 },
      { ...CLEAN, index: 'buses', staleRemoved: 1 },
    ]);

    await expect(service.reindex()).resolves.toEqual({
      message: 'Reindex complete',
      counts: { parts: 2 },
      staleRemoved: 4,
    });
    expect(steps).toEqual(['settings', 'write', 'remove stale']);
  });

  it.each([
    ['the check of an index failed', { ...CLEAN, error: 'timeout' }],
    ['a delete was not confirmed', { ...CLEAN, staleDeleteUnknown: 2 }],
  ])('fails and names the index when %s', async (_name, entry) => {
    await expect(reindexWith([entry]).service.reindex()).rejects.toThrow('Stale documents may remain in: parts');
  });
});
