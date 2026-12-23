import { SearchService } from './search.service';
import { createTypedMock } from '../../test/helpers/mock-factory';
import { OperatorLiveService } from '../operators/operator-live.service';

describe('TASK 3a: unified dealType (SALE/RENTAL/WANTED) across listings, buses, equipment, and parts', () => {
  it('single-index Meilisearch filter uses dealType uniformly across listings, buses, equipment, and parts', async () => {
    const searchFn = jest.fn(async () => ({ hits: [], estimatedTotalHits: 0, processingTimeMs: 1 }));
    const meili = {
      index: jest.fn(() => ({ search: searchFn })),
    };
    const service = new SearchService(meili as never, {} as never, {} as never, createTypedMock<OperatorLiveService>());

    await service.search({ entityType: 'equipment', dealType: 'SALE' });
    expect((searchFn.mock.calls[0] as unknown as [string, { filter: string }])[1].filter).toContain(
      'dealType = "SALE"',
    );

    await service.search({ entityType: 'buses', dealType: 'RENTAL' });
    expect((searchFn.mock.calls[1] as unknown as [string, { filter: string }])[1].filter).toContain(
      'dealType = "RENTAL"',
    );

    await service.search({ entityType: 'parts', dealType: 'WANTED' });
    expect((searchFn.mock.calls[2] as unknown as [string, { filter: string }])[1].filter).toContain(
      'dealType = "WANTED"',
    );

    await service.search({ entityType: 'listings', dealType: 'SALE' });
    expect((searchFn.mock.calls[3] as unknown as [string, { filter: string }])[1].filter).toContain(
      'dealType = "SALE"',
    );
  });

  it('DB fallback where.dealType uses SALE/RENTAL/WANTED uniformly across sections', async () => {
    const eqFindMany = jest.fn(async () => []);
    const eqCount = jest.fn(async () => 0);
    const busFindMany = jest.fn(async () => []);
    const busCount = jest.fn(async () => 0);
    const partFindMany = jest.fn(async () => []);
    const partCount = jest.fn(async () => 0);
    const listFindMany = jest.fn(async () => []);
    const listCount = jest.fn(async () => 0);
    const meiliDown = {
      index: jest.fn(() => ({ search: jest.fn().mockRejectedValue(new Error('down')) })),
    };
    const prisma = {
      equipmentListing: { findMany: eqFindMany, count: eqCount },
      busListing: { findMany: busFindMany, count: busCount },
      sparePart: { findMany: partFindMany, count: partCount },
      listing: { findMany: listFindMany, count: listCount },
    };
    const service = new SearchService(meiliDown as never, prisma as never, {} as never, createTypedMock<OperatorLiveService>());

    await service.search({ entityType: 'equipment', dealType: 'SALE' });
    expect((eqFindMany.mock.calls[0] as unknown as [{ where: { dealType?: string } }])[0].where.dealType).toBe('SALE');

    await service.search({ entityType: 'buses', dealType: 'RENTAL' });
    expect((busFindMany.mock.calls[0] as unknown as [{ where: { dealType?: string } }])[0].where.dealType).toBe('RENTAL');

    await service.search({ entityType: 'parts', dealType: 'WANTED' });
    expect((partFindMany.mock.calls[0] as unknown as [{ where: { dealType?: string } }])[0].where.dealType).toBe('WANTED');

    await service.search({ entityType: 'listings', dealType: 'SALE' });
    expect((listFindMany.mock.calls[0] as unknown as [{ where: { dealType?: string } }])[0].where.dealType).toBe('SALE');
  });

  it('view=sections with dealType=SALE includes listings, buses, equipment, and parts with dealType = "SALE"', async () => {
    const multiSearch = jest.fn(async ({ queries }: { queries: { indexUid: string; filter: string }[] }) => ({
      results: queries.map((q) => ({ indexUid: q.indexUid, hits: [], estimatedTotalHits: 0, processingTimeMs: 1 })),
    }));
    const service = new SearchService({ multiSearch } as never, {} as never, {} as never, createTypedMock<OperatorLiveService>());

    await service.search({ q: 'a', view: 'sections', dealType: 'SALE' });
    const queries = (multiSearch.mock.calls[0] as unknown as [{ queries: { indexUid: string; filter: string }[] }])[0]
      .queries;
    for (const uid of ['listings', 'buses', 'equipment', 'parts']) {
      const q = queries.find((item) => item.indexUid === uid);
      expect(q).toBeDefined();
      expect(q!.filter).toContain('dealType = "SALE"');
    }
  });
});
