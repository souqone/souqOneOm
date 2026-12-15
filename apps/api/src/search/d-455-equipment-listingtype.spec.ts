import { SearchService, toIndexListingType } from './search.service';
import { SEARCHABLE_INDEXES } from './search-visibility';

describe('D-455: map public listingType (SALE/RENTAL) to equipment enum values', () => {
  describe('toIndexListingType unit', () => {
    it('maps equipment SALE/RENTAL to EQUIPMENT_SALE/EQUIPMENT_RENT and leaves other indexes unchanged', () => {
      expect(toIndexListingType('equipment', 'SALE')).toBe('EQUIPMENT_SALE');
      expect(toIndexListingType('equipment', 'RENTAL')).toBe('EQUIPMENT_RENT');

      for (const idx of SEARCHABLE_INDEXES) {
        if (idx === 'equipment') continue;
        expect(toIndexListingType(idx, 'SALE')).toBe('SALE');
        expect(toIndexListingType(idx, 'RENTAL')).toBe('RENTAL');
      }
    });
  });

  describe('SearchService Meilisearch & DB fallback filters', () => {
    it('single-index Meilisearch filter maps SALE/RENTAL for equipment and keeps SALE/RENTAL for listings', async () => {
      const eqSearch = jest.fn(async () => ({ hits: [], estimatedTotalHits: 0, processingTimeMs: 1 }));
      const listSearch = jest.fn(async () => ({ hits: [], estimatedTotalHits: 0, processingTimeMs: 1 }));
      const meili = {
        index: jest.fn((name: string) => ({
          search: name === 'equipment' ? eqSearch : listSearch,
        })),
      };
      const service = new SearchService(meili as never, {} as never, {} as never);

      await service.search({ entityType: 'equipment', listingType: 'SALE' });
      expect((eqSearch.mock.calls[0] as unknown as [string, { filter: string }])[1].filter).toContain(
        'listingType = "EQUIPMENT_SALE"',
      );

      await service.search({ entityType: 'equipment', listingType: 'RENTAL' });
      expect((eqSearch.mock.calls[1] as unknown as [string, { filter: string }])[1].filter).toContain(
        'listingType = "EQUIPMENT_RENT"',
      );

      await service.search({ entityType: 'listings', listingType: 'SALE' });
      expect((listSearch.mock.calls[0] as unknown as [string, { filter: string }])[1].filter).toContain(
        'listingType = "SALE"',
      );
    });

    it('DB fallback where.listingType maps SALE/RENTAL for equipment and keeps SALE for listings', async () => {
      const eqFindMany = jest.fn(async () => []);
      const eqCount = jest.fn(async () => 0);
      const listFindMany = jest.fn(async () => []);
      const listCount = jest.fn(async () => 0);
      const meiliDown = {
        index: jest.fn(() => ({ search: jest.fn().mockRejectedValue(new Error('down')) })),
      };
      const prisma = {
        equipmentListing: { findMany: eqFindMany, count: eqCount },
        listing: { findMany: listFindMany, count: listCount },
      };
      const service = new SearchService(meiliDown as never, prisma as never, {} as never);

      await service.search({ entityType: 'equipment', listingType: 'SALE' });
      expect((eqFindMany.mock.calls[0] as unknown as [{ where: { listingType?: string } }])[0].where.listingType).toBe(
        'EQUIPMENT_SALE',
      );

      await service.search({ entityType: 'equipment', listingType: 'RENTAL' });
      expect((eqFindMany.mock.calls[1] as unknown as [{ where: { listingType?: string } }])[0].where.listingType).toBe(
        'EQUIPMENT_RENT',
      );

      await service.search({ entityType: 'listings', listingType: 'SALE' });
      expect((listFindMany.mock.calls[0] as unknown as [{ where: { listingType?: string } }])[0].where.listingType).toBe(
        'SALE',
      );
    });

    it('view=sections with listingType=SALE maps equipment to EQUIPMENT_SALE and keeps listings as SALE', async () => {
      const multiSearch = jest.fn(async ({ queries }: { queries: { indexUid: string; filter: string }[] }) => ({
        results: queries.map((q) => ({ indexUid: q.indexUid, hits: [], estimatedTotalHits: 0, processingTimeMs: 1 })),
      }));
      const service = new SearchService({ multiSearch } as never, {} as never, {} as never);

      await service.search({ q: 'a', view: 'sections', listingType: 'SALE' });
      const queries = (multiSearch.mock.calls[0] as unknown as [{ queries: { indexUid: string; filter: string }[] }])[0]
        .queries;
      const eqQ = queries.find((q) => q.indexUid === 'equipment');
      const listQ = queries.find((q) => q.indexUid === 'listings');
      expect(eqQ).toBeDefined();
      expect(listQ).toBeDefined();
      expect(eqQ!.filter).toContain('listingType = "EQUIPMENT_SALE"');
      expect(listQ!.filter).toContain('listingType = "SALE"');
    });
  });
});
