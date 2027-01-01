import { closeTestApp, createTestApp, getApp } from '../setup';
import { itReadsAllAsTheSectionListsDo, seedMixedSections } from '../helpers/search-sections';
import { SearchReindexService } from '../../src/search/search-reindex.service';
import { SearchService } from '../../src/search/search.service';

describe('Chain Test — «all» reads each section as its page does (Real Meilisearch)', () => {
  beforeAll(async () => {
    const app = await createTestApp({ useRealMeili: true });
    await seedMixedSections();
    await app.get(SearchReindexService).reindex();
    // PostgreSQL answers when Meilisearch refuses a search, and would hide it here.
    const search = getApp().get(SearchService);
    const matchingIds = search.matchingIds.bind(search);
    Object.assign(search, {
      matchingIds: async (...asked: Parameters<typeof matchingIds>) => {
        const ids = await matchingIds(...asked);
        if (ids === null) throw new Error('Meilisearch did not answer');
        return ids;
      },
    });
  });

  afterAll(closeTestApp);

  itReadsAllAsTheSectionListsDo();
});
