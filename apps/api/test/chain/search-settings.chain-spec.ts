import { INestApplication } from '@nestjs/common';
import type { MeiliSearch } from 'meilisearch';
import { closeTestApp, createTestApp, getPrisma, registerUser, uniqueId } from '../setup';
import { MEILI_CLIENT } from '../../src/search/meili.provider';
import { SearchService } from '../../src/search/search.service';
import { waitForMeiliTasks } from './chain-helpers';

/** The settings a deploy brings, on the documents the previous version left in the index. */
describe('Chain Test — search settings reach the documents already in the index (Real Meilisearch)', () => {
  let app: INestApplication;
  let meili: MeiliSearch;
  let search: SearchService;

  beforeAll(async () => {
    app = await createTestApp({ useRealMeili: true });
    meili = app.get<MeiliSearch>(MEILI_CLIENT);
    search = app.get(SearchService);
  });

  afterAll(async () => {
    await meili.index('listings').deleteDocument('settings-car');
    await meili.index('listings').deleteDocument('settings-rent');
    await meili.index('operators').deleteDocument('settings-operator');
    await waitForMeiliTasks(meili);
    await closeTestApp();
  });

  it('a make is found by the Arabic name the catalog gives it', async () => {
    const make = `Zq${uniqueId().replace(/\W|_/g, '').slice(-8)}`;
    await meili.index('listings').addDocuments([{ id: 'settings-car', title: 'للبيع', make, status: 'ACTIVE' }]);
    await getPrisma().brand.create({ data: { name: make, nameAr: 'زرقفيات', slug: make.toLowerCase() } });

    await search.configureIndexes();
    await waitForMeiliTasks(meili);

    expect(await search.matchingIds('listings', 'زرقفيات')).toEqual(['settings-car']);
  });

  it('an operator is found by words the previous version did not search', async () => {
    const operators = meili.index('operators');
    await operators.updateSettings({ searchableAttributes: ['title'] });
    await operators.addDocuments([
      { id: 'settings-operator', title: 'خبرة', searchTerms: ['زعفران'], status: 'ACTIVE' },
    ]);
    await waitForMeiliTasks(meili);
    expect(await search.matchingIds('operators', 'زعفران')).toEqual([]);

    await search.configureIndexes();
    await waitForMeiliTasks(meili);

    expect(await search.matchingIds('operators', 'زعفران')).toEqual(['settings-operator']);
  });

  it('a rent is found by its price with no reindex', async () => {
    const id = 'settings-rent';
    const rent = { id, title: 'للإيجار', make: 'Toyota', model: 'Camry', dealType: 'RENTAL' as const, price: 8000, monthlyPrice: 250 };
    const sellerId = (await registerUser()).user.id;
    await getPrisma().listing.create({ data: { ...rent, slug: id, description: 'سيارة', year: 2020, status: 'ACTIVE', sellerId } });
    const cars = meili.index('listings');
    await cars.updateSettings({ filterableAttributes: ['price', 'dealType', 'status'] });
    await cars.addDocuments([{ ...rent, status: 'ACTIVE' }]);
    await waitForMeiliTasks(meili);

    await search.configureIndexes();
    await waitForMeiliTasks(meili);

    const { items } = await search.search({ entityType: 'listings', dealType: 'RENTAL', minPrice: 200, maxPrice: 300 });
    expect(items).toEqual([expect.objectContaining({ id })]);
  });
});
