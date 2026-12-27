import { closeTestApp, createTestApp, getApp, getPrisma, registerUser } from '../setup';
import { seedPricedAds } from '../helpers/priced-ads';
import { itReadsPricesAsTheListsDo } from '../helpers/search-prices';
import { SearchReindexService } from '../../src/search/search-reindex.service';
import { SearchService } from '../../src/search/search.service';

describe('Chain Test — a search reads prices as the section lists do (Real Meilisearch)', () => {
  beforeAll(async () => {
    const app = await createTestApp({ useRealMeili: true });
    await seedPricedAds(getPrisma(), (await registerUser()).user.id);
    await app.get(SearchReindexService).reindex();
    // PostgreSQL answers when Meilisearch refuses a filter, and would hide it here.
    Object.assign(getApp().get(SearchService), {
      fallbackSearch: async () => {
        throw new Error('Meilisearch did not answer');
      },
    });
  });

  afterAll(closeTestApp);

  itReadsPricesAsTheListsDo();
});
