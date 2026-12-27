import { createMockPrisma } from '../../test/helpers/mock-factory';
import { nobodyLive } from '../../test/helpers/operator-live';
import { noKnownMake } from '../../test/helpers/search-mocks';
import type { PrismaService } from '../prisma/prisma.service';
import type { SearchQueryDto } from './dto/search-query.dto';
import { SearchService } from './search.service';
import { INDEX_TO_DELEGATE, SEARCHABLE_INDEXES, SearchableIndex } from './search-visibility';

interface AskedOfMeili {
  indexUid: string;
  filter: string;
}

/** Meilisearch finds «found» in every index, and PostgreSQL holds 40 ads of each group. */
function searchOn() {
  const search = jest.fn(async (_text: string, _asked: { filter: string }) => ({ hits: [{ id: 'found' }] }));
  const multiSearch = jest.fn(async ({ queries }: { queries: AskedOfMeili[] }) => ({
    results: queries.map(({ indexUid }) => ({ indexUid, hits: [], estimatedTotalHits: 7 })),
  }));
  const findMany = jest.fn(async (_asked: { where: { AND: object[] } }) => []);
  const delegate = { findMany, count: async () => 40 };
  const prisma = createMockPrisma<PrismaService>(
    Object.fromEntries(SEARCHABLE_INDEXES.map((index) => [INDEX_TO_DELEGATE[index], delegate])),
  );
  const service = new SearchService({ index: () => ({ search }), multiSearch }, prisma, noKnownMake, nobodyLive);
  return { service, search, multiSearch, findMany };
}

const DAY = '(dailyPrice >= 10 AND dailyPrice <= 20';
const MONTH_WHEN_NO_DAY =
  '(((dailyPrice IS NULL OR dailyPrice NOT EXISTS) OR dailyPrice = 0) AND monthlyPrice >= 10 AND monthlyPrice <= 20))';

describe('the price range of a search', () => {
  it.each<[string, SearchableIndex, Partial<SearchQueryDto>, string]>([
    ['the daily rent, or the monthly one with no daily', 'buses', { dealType: 'RENTAL' }, `${DAY} OR ${MONTH_WHEN_NO_DAY}`],
    ['the sale price with no deal type', 'listings', {}, 'price >= 10 AND price <= 20 AND dealType = "SALE"'],
    ['the price of a part, whatever its deal type', 'parts', {}, 'price >= 10 AND price <= 20 AND status = "ACTIVE"'],
  ])('is asked of %s', async (_price, entityType, asked, filter) => {
    const { service, search } = searchOn();

    await service.search({ entityType, minPrice: 10, maxPrice: 20, ...asked });

    expect(search.mock.calls[0][1].filter).toContain(filter);
  });
});

describe('a search sorted by price', () => {
  it('orders in PostgreSQL the ads whose text Meilisearch matched', async () => {
    const { service, findMany } = searchOn();

    await service.search({ entityType: 'equipment', dealType: 'RENTAL', q: 'رافعة', sortBy: 'price:asc' });

    const { where } = findMany.mock.calls[0][0];
    expect(where.AND[0]).toEqual(expect.objectContaining({ AND: [{ id: { in: ['found'] } }], status: 'ACTIVE' }));
  });

  it('leaves the sections with one price to Meilisearch, and keeps the sections in their order', async () => {
    const { service, multiSearch } = searchOn();

    const { sections } = (await service.search({ view: 'sections', sortBy: 'price:desc' })) as {
      sections: { entityType: string; total: number }[];
    };

    expect(multiSearch.mock.calls[0][0].queries.map(({ indexUid }) => indexUid)).toEqual(['parts', 'services', 'operators']);
    expect(sections.map(({ entityType }) => entityType)).toEqual([...SEARCHABLE_INDEXES]);
  });

  it('counts the ads of every group in the total', async () => {
    const { service } = searchOn();

    const { meta } = (await service.search({ entityType: 'buses', dealType: 'RENTAL', sortBy: 'price:asc' })) as {
      meta: { total: number; totalPages: number };
    };

    expect(meta).toEqual(expect.objectContaining({ total: 80, totalPages: 4 }));
  });
});
