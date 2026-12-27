import { Test, TestingModule } from '@nestjs/testing';
import { SearchService, FILTER_SUPPORT, supportsRequestedFilters } from './search.service';
import { PartMakesNormalizer } from '../parts/part-makes.normalizer';
import { PrismaService } from '../prisma/prisma.service';
import { MEILI_CLIENT } from './meili.provider';
import { OperatorLiveService } from '../operators/operator-live.service';
import { nobodyLive } from '../../test/helpers/operator-live';
import { INDEX_TO_DELEGATE, SearchableIndex, getOwnerRelationForDelegate } from './search-visibility';
import { VisibilityPrismaDelegateName } from '../common/constants/owner-visibility.registry';
import { invalidInput } from '../../test/helpers/invalid-input';
import { createTypedMock } from '../../test/helpers/mock-factory';
import { noKnownMake } from '../../test/helpers/search-mocks';

describe('SearchService - Owner Relation & Visibility Filters', () => {
  let service: SearchService;
  let mockPrisma: any;
  let mockMeili: any;

  beforeEach(async () => {
    mockMeili = {
      index: jest.fn().mockReturnValue({
        addDocuments: jest.fn().mockResolvedValue(undefined),
      }),
    };

    mockPrisma = {
      listing: { findMany: jest.fn().mockResolvedValue([]) },
      sparePart: { findMany: jest.fn().mockResolvedValue([]) },
      carService: { findMany: jest.fn().mockResolvedValue([]) },
      driverJob: { findMany: jest.fn().mockResolvedValue([]) },
      busListing: { findMany: jest.fn().mockResolvedValue([]) },
      equipmentListing: { findMany: jest.fn().mockResolvedValue([]) },
      operatorListing: { findMany: jest.fn().mockResolvedValue([]) },
      busManufacturer: { findMany: async () => [{ id: 'higer', name: 'Higer', nameAr: 'هايجر' }] },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SearchService,
        PartMakesNormalizer,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: MEILI_CLIENT, useValue: mockMeili },
        { provide: OperatorLiveService, useValue: nobodyLive },
      ],
    }).compile();

    service = module.get<SearchService>(SearchService);
  });

  describe('getOwnerRelationForDelegate helper', () => {
    it('should correctly resolve relation for all 7 search entity delegates matching the registry', () => {
      const expectations = [
        { index: 'listings', delegate: INDEX_TO_DELEGATE['listings'], expected: 'seller' },
        { index: 'parts', delegate: INDEX_TO_DELEGATE['parts'], expected: 'seller' },
        { index: 'services', delegate: INDEX_TO_DELEGATE['services'], expected: 'user' },
        { index: 'jobs', delegate: INDEX_TO_DELEGATE['jobs'], expected: 'user' },
        { index: 'buses', delegate: INDEX_TO_DELEGATE['buses'], expected: 'user' },
        { index: 'equipment', delegate: INDEX_TO_DELEGATE['equipment'], expected: 'user' },
        { index: 'operators', delegate: INDEX_TO_DELEGATE['operators'], expected: 'user' },
      ];

      for (const { delegate, expected } of expectations) {
        expect(delegate).toBeDefined();
        const rel = getOwnerRelationForDelegate(delegate);
        expect(rel).toBe(expected);
      }
    });

    it('should throw clear error when delegate is not found in OWNER_VISIBILITY_REGISTRY', () => {
      expect(() => getOwnerRelationForDelegate(invalidInput<VisibilityPrismaDelegateName>('unknownDelegate', 'intentional unknown delegate'))).toThrow(
        'Owner relation not found in OWNER_VISIBILITY_REGISTRY for delegate "unknownDelegate"',
      );
    });
  });

  describe('reindexAll', () => {
    it('should query all 7 verticals with hiddenByOwnerStatus: false, status: ACTIVE, and ownerRelation: ACTIVE', async () => {
      await service.reindexAll();

      expect(mockPrisma.listing.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            status: 'ACTIVE',
            hiddenByOwnerStatus: false,
            hiddenByModeration: false,
            seller: { status: 'ACTIVE' },
          },
        }),
      );

      expect(mockPrisma.sparePart.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            status: 'ACTIVE',
            hiddenByOwnerStatus: false,
            hiddenByModeration: false,
            seller: { status: 'ACTIVE' },
            deletedAt: null,
          },
        }),
      );

      expect(mockPrisma.carService.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            status: 'ACTIVE',
            hiddenByOwnerStatus: false,
            hiddenByModeration: false,
            user: { status: 'ACTIVE' },
            deletedAt: null,
          },
        }),
      );

      expect(mockPrisma.driverJob.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            status: 'ACTIVE',
            hiddenByOwnerStatus: false,
            user: { status: 'ACTIVE' },
          },
        }),
      );

      expect(mockPrisma.busListing.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            status: 'ACTIVE',
            deletedAt: null,
            hiddenByOwnerStatus: false,
            hiddenByModeration: false,
            user: { status: 'ACTIVE' },
          },
        }),
      );

      expect(mockPrisma.equipmentListing.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            status: 'ACTIVE',
            deletedAt: null,
            hiddenByOwnerStatus: false,
            hiddenByModeration: false,
            user: { status: 'ACTIVE' },
          },
        }),
      );

      expect(mockPrisma.operatorListing.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            status: 'ACTIVE',
            hiddenByOwnerStatus: false,
            hiddenByModeration: false,
            user: { status: 'ACTIVE' },
          },
        }),
      );
    });
  });

  describe('fallbackSearch', () => {
    let fallbackService: SearchService;

    beforeEach(async () => {
      const failingMeili = {
        index: jest.fn().mockReturnValue({
          search: jest.fn().mockRejectedValue(new Error('Meilisearch down')),
        }),
      };
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          SearchService,
          PartMakesNormalizer,
          { provide: PrismaService, useValue: mockPrisma },
          { provide: MEILI_CLIENT, useValue: failingMeili },
          { provide: OperatorLiveService, useValue: nobodyLive },
        ],
      }).compile();

      fallbackService = module.get<SearchService>(SearchService);
    });

    it('should include ownerRelation: { status: "ACTIVE" } (from buildVisibleWhere) for all 6 searchable indexes', async () => {
      const indexDelegates: Array<{
        index: SearchableIndex;
        delegate: { findMany: jest.Mock; count?: jest.Mock };
        expectedRel: string;
      }> = [
        { index: 'listings', delegate: mockPrisma.listing, expectedRel: 'seller' },
        { index: 'parts', delegate: mockPrisma.sparePart, expectedRel: 'seller' },
        { index: 'services', delegate: mockPrisma.carService, expectedRel: 'user' },
        { index: 'buses', delegate: mockPrisma.busListing, expectedRel: 'user' },
        { index: 'equipment', delegate: mockPrisma.equipmentListing, expectedRel: 'user' },
        { index: 'operators', delegate: mockPrisma.operatorListing, expectedRel: 'user' },
      ];

      for (const { index, delegate, expectedRel } of indexDelegates) {
        delegate.findMany.mockResolvedValue([]);
        delegate.count = jest.fn().mockResolvedValue(0);

        await fallbackService.search({ entityType: index, q: '', page: 1, limit: 10 });

        expect(delegate.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              status: 'ACTIVE',
              hiddenByOwnerStatus: false,
              [expectedRel]: { status: 'ACTIVE' },
            }),
          }),
        );
      }
    });

    it('should preserve existing search filters in where.AND alongside the ownerRelation filter', async () => {
      mockPrisma.listing.findMany.mockResolvedValue([]);
      mockPrisma.listing.count = jest.fn().mockResolvedValue(0);

      await fallbackService.search({ entityType: 'listings', q: 'toyota camry', page: 1, limit: 10 });

      expect(mockPrisma.listing.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: 'ACTIVE',
            hiddenByOwnerStatus: false,
            AND: [
              {
                AND: expect.arrayContaining([
                  // Keyword filters for 'toyota' and 'camry'
                  expect.objectContaining({
                    OR: expect.arrayContaining([
                      expect.objectContaining({ title: { contains: 'toyota', mode: 'insensitive' } }),
                    ]),
                  }),
                  expect.objectContaining({
                    OR: expect.arrayContaining([
                      expect.objectContaining({ title: { contains: 'camry', mode: 'insensitive' } }),
                    ]),
                  }),
                ]),
              },
            ],
            // Owner active relation filter (buildVisibleWhere)
            seller: { status: 'ACTIVE' },
          }),
        }),
      );
    });
  });

  describe('fallbackAutocomplete', () => {
    let fallbackService: SearchService;

    beforeEach(async () => {
      const failingMeili = {
        index: jest.fn().mockReturnValue({
          search: jest.fn().mockRejectedValue(new Error('Meilisearch down')),
        }),
      };
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          SearchService,
          PartMakesNormalizer,
          { provide: PrismaService, useValue: mockPrisma },
          { provide: MEILI_CLIENT, useValue: failingMeili },
          { provide: OperatorLiveService, useValue: nobodyLive },
        ],
      }).compile();

      fallbackService = module.get<SearchService>(SearchService);
    });

    it('should include hiddenByOwnerStatus: false and ownerRelation: { status: ACTIVE } in where clause for listing, sparePart, and carService', async () => {
      mockPrisma.listing.findMany.mockResolvedValue([]);
      mockPrisma.sparePart.findMany.mockResolvedValue([]);
      mockPrisma.carService.findMany.mockResolvedValue([]);

      await fallbackService.autocomplete('toyota', 8);

      expect(mockPrisma.listing.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: 'ACTIVE',
            hiddenByOwnerStatus: false,
            seller: { status: 'ACTIVE' },
          }),
        }),
      );

      expect(mockPrisma.sparePart.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: 'ACTIVE',
            hiddenByOwnerStatus: false,
            seller: { status: 'ACTIVE' },
          }),
        }),
      );

      expect(mockPrisma.carService.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: 'ACTIVE',
            hiddenByOwnerStatus: false,
            user: { status: 'ACTIVE' },
          }),
        }),
      );
    });
  });

  describe('TASK 3a & F6: dealType across sections and parts/equipment make filters', () => {
    it('supportsRequestedFilters includes buses, listings, equipment, and parts for dealType, and skips services/operators', () => {
      expect(supportsRequestedFilters('buses', { dealType: 'SALE' })).toBe(true);
      expect(supportsRequestedFilters('buses', { dealType: 'RENTAL' })).toBe(true);
      expect(supportsRequestedFilters('buses', { dealType: 'WANTED' })).toBe(true);
      expect(supportsRequestedFilters('equipment', { dealType: 'WANTED' })).toBe(true);
      expect(supportsRequestedFilters('parts', { dealType: 'SALE' })).toBe(true);
      expect(supportsRequestedFilters('listings', { dealType: 'WANTED' })).toBe(true);
      expect(supportsRequestedFilters('services', { dealType: 'SALE' })).toBe(false);
      expect(supportsRequestedFilters('operators', { dealType: 'SALE' })).toBe(false);
      expect(supportsRequestedFilters('parts', { make: 'Toyota' })).toBe(true);
      expect(supportsRequestedFilters('equipment', { make: 'Caterpillar' })).toBe(true);
      expect(supportsRequestedFilters('buses', { make: 'Yutong' })).toBe(true);
      expect(supportsRequestedFilters('services', { make: 'Toyota' })).toBe(false);
      expect(FILTER_SUPPORT.parts.make).toBe('compatibleMakes');
      expect(FILTER_SUPPORT.equipment.make).toBe('make');
    });

    it('builds Meilisearch filter strings for parts compatibleMakes (X OR all) and equipment make', async () => {
      const multiSearch = jest.fn(
        async ({ queries }: { queries: { indexUid: string; filter: string }[] }) => ({
          results: queries.map((q) => ({
            indexUid: q.indexUid,
            hits: [],
            estimatedTotalHits: 0,
            processingTimeMs: 1,
          })),
        }),
      );
      const normalizer = {
        resolveFilterMake: jest.fn(async (val: string) =>
          val.toLowerCase() === 'toyota' ? 'Toyota' : val.toLowerCase() === 'all' ? 'all' : null,
        ),
      } as unknown as PartMakesNormalizer;
      const searchService = new SearchService(
        { multiSearch } as never,
        mockPrisma,
        normalizer,
        createTypedMock<OperatorLiveService>(),
      );

      await searchService.search({ q: 'part', view: 'sections', make: 'toyota' });
      const makeQueries = multiSearch.mock.calls[0][0].queries as { indexUid: string; filter: string }[];
      const partsMake = makeQueries.find((q) => q.indexUid === 'parts');
      const listingsMake = makeQueries.find((q) => q.indexUid === 'listings');
      const equipmentMake = makeQueries.find((q) => q.indexUid === 'equipment');
      expect(partsMake).toBeDefined();
      expect(partsMake!.filter).toContain('(compatibleMakes = "Toyota" OR compatibleMakes = "all")');
      expect(listingsMake!.filter).toContain('make = "toyota"');
      expect(equipmentMake!.filter).toContain('make = "toyota"');
    });

    it.each(['higer', 'هايجر'])('asks the buses for both names of the maker «%s»', async (make) => {
      const multiSearch = jest.fn().mockResolvedValue({ results: [] });
      const searchService = new SearchService({ multiSearch } as never, mockPrisma, noKnownMake, createTypedMock<OperatorLiveService>());

      await searchService.search({ view: 'sections', make });

      const queries: { indexUid: string; filter: string }[] = multiSearch.mock.calls[0][0].queries;
      const filterOf = (index: string) => queries.find(({ indexUid }) => indexUid === index)?.filter;
      expect(filterOf('buses')).toContain('(make = "Higer" OR make = "هايجر")');
      expect(filterOf('listings')).toContain(`make = "${make}"`);
    });

    it('asks PostgreSQL for both names too when Meilisearch is down', async () => {
      const down = { index: () => ({ search: () => Promise.reject(new Error('Meilisearch down')) }) };
      mockPrisma.busListing.count = async () => 0;
      const searchService = new SearchService(down as never, mockPrisma, noKnownMake, createTypedMock<OperatorLiveService>());

      await searchService.search({ entityType: 'buses', make: 'هايجر' });

      const [{ where }] = mockPrisma.busListing.findMany.mock.calls[0];
      expect(where.make).toEqual({ in: ['Higer', 'هايجر'], mode: 'insensitive' });
    });

    it('drops parts without 400 when resolveFilterMake returns null for an unknown make', async () => {
      const searchFn = jest.fn(async () => ({ hits: [], estimatedTotalHits: 0, processingTimeMs: 1 }));
      const normalizer = {
        resolveFilterMake: jest.fn(async () => null),
      } as unknown as PartMakesNormalizer;
      const searchService = new SearchService(
        { index: jest.fn(() => ({ search: searchFn })) } as never,
        mockPrisma,
        normalizer,
        createTypedMock<OperatorLiveService>(),
      );

      const res = await searchService.search({ entityType: 'parts', make: 'UnknownBrand123' });
      expect(res).toEqual({
        items: [],
        meta: { total: 0, page: 1, limit: 20, totalPages: 0, processingTimeMs: 0 },
      });
      expect(searchFn).not.toHaveBeenCalled();
    });

    it('applies parts compatibleMakes hasSome in DB fallback path', async () => {
      const failingMeili = {
        index: jest.fn().mockReturnValue({
          search: jest.fn().mockRejectedValue(new Error('Meilisearch down')),
        }),
      };
      const normalizer = {
        resolveFilterMake: jest.fn(async () => 'Toyota'),
      } as unknown as PartMakesNormalizer;
      mockPrisma.sparePart.findMany.mockResolvedValue([]);
      mockPrisma.sparePart.count = jest.fn().mockResolvedValue(0);

      const fbService = new SearchService(
        failingMeili as never,
        mockPrisma,
        normalizer,
        createTypedMock<OperatorLiveService>(),
      );

      await fbService.search({ entityType: 'parts', make: 'toyota' });
      expect(mockPrisma.sparePart.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            compatibleMakes: { hasSome: ['Toyota', 'all'] },
          }),
        }),
      );
    });
  });
});
