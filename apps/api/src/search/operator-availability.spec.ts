import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { SearchQueryDto } from './dto/search-query.dto';
import { SearchService } from './search.service';
import { createMockPrisma, createTypedMock } from '../../test/helpers/mock-factory';
import { prismaWhereVisible } from '../../test/helpers/search-mocks';
import { PartMakesNormalizer } from '../parts/part-makes.normalizer';
import { PrismaService } from '../prisma/prisma.service';
import { nobodyLive, operatorLiveOf } from '../../test/helpers/operator-live';

interface MeiliQuery {
  indexUid: string;
  sort?: string[];
  filter?: string;
}

const operatorHits = [
  { id: 'op-1', title: 'a', ownerId: 'owner-online' },
  { id: 'op-2', title: 'b', ownerId: 'owner-offline' },
];

function setup() {
  const search = jest.fn(async (_q: string, _params: { sort?: string[]; filter?: string }) => ({
    hits: operatorHits,
    estimatedTotalHits: operatorHits.length,
    processingTimeMs: 1,
  }));
  const multiSearch = jest.fn(async ({ queries }: { queries: MeiliQuery[] }) => ({
    results: queries.map((query) => ({
      indexUid: query.indexUid,
      hits: query.indexUid === 'operators' ? operatorHits : [],
      estimatedTotalHits: 0,
    })),
  }));
  const operatorLive = operatorLiveOf({ 'owner-online': { isOnline: true, averageRating: 4.5, reviewCount: 8 } });
  const readLive = jest.spyOn(operatorLive, 'read');
  const service = new SearchService(
    { index: () => ({ search }), multiSearch },
    prismaWhereVisible(),
    createTypedMock<PartMakesNormalizer>(),
    operatorLive,
  );
  return { service, search, multiSearch, readLive };
}

describe('operator availability in search', () => {
  it.each<[SearchQueryDto['sortBy'], string[]]>([
    [undefined, ['isAvailableForWork:desc']],
    ['price:asc', ['isAvailableForWork:desc', 'dailyRate:asc']],
  ])('lists available operators first (sortBy=%s)', async (sortBy, expected) => {
    const { service, search } = setup();

    await service.search({ entityType: 'operators', sortBy });

    const sort = search.mock.calls[0][1].sort ?? [];
    expect(sort.slice(0, expected.length)).toEqual(expected);
  });

  it('gives the operators index no special order in a mixed "all" search', async () => {
    const { service, multiSearch } = setup();

    await service.search({ q: 'x' });

    const operators = multiSearch.mock.calls[0][0].queries.find((q) => q.indexUid === 'operators');
    expect(operators).toBeDefined();
    expect(operators?.sort ?? []).not.toContain('isAvailableForWork:desc');
  });

  it('reads no presence or rating for a search without operators', async () => {
    const { service, readLive } = setup();

    await service.search({ entityType: 'services' });

    expect(readLive).not.toHaveBeenCalled();
  });

  it('filters the operators index by availableNow', async () => {
    const { service, search } = setup();

    await service.search({ entityType: 'operators', availableNow: true });

    expect(search.mock.calls[0][1].filter).toContain('isAvailableForWork = true');
  });

  it('searches only operators when availableNow is set on an "all" search', async () => {
    const { service, search, multiSearch } = setup();

    await service.search({ q: 'x', availableNow: true });

    expect(multiSearch).not.toHaveBeenCalled();
    expect(search.mock.calls[0][1].filter).toContain('isAvailableForWork = true');
  });

  it('gives each operator hit its presence and rating with one lookup, without its owner id', async () => {
    const { service, readLive } = setup();

    const result = await service.search({ entityType: 'operators' });
    if (!('items' in result)) throw new Error('expected a flat result');

    expect(readLive).toHaveBeenCalledTimes(1);
    expect(readLive).toHaveBeenCalledWith(['owner-online', 'owner-offline']);
    expect(result.items).toMatchObject([
      { id: 'op-1', isOnline: true, averageRating: 4.5, reviewCount: 8 },
      { id: 'op-2', isOnline: false, averageRating: null, reviewCount: 0 },
    ]);
    expect(result.items.some((item) => 'ownerId' in item)).toBe(false);
  });

  it('keeps available operators first when PostgreSQL answers instead of Meilisearch', async () => {
    const findMany = jest.fn(async () => []);
    const service = new SearchService(
      { index: () => ({ search: jest.fn().mockRejectedValue(new Error('down')) }) },
      createMockPrisma<PrismaService>({ operatorListing: { findMany, count: jest.fn(async () => 0) } }),
      createTypedMock<PartMakesNormalizer>(),
      nobodyLive,
    );

    await service.search({ entityType: 'operators', availableNow: true });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ isAvailableForWork: true }),
        orderBy: [{ isAvailableForWork: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      }),
    );
  });

  it.each([
    ['true', true],
    ['false', false],
  ])('reads availableNow=%s from the query string', (raw, expected) => {
    expect(plainToInstance(SearchQueryDto, { availableNow: raw }).availableNow).toBe(expected);
  });
});
