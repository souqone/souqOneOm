import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  SearchService,
  escapeMeiliFilterValue,
  getOwnerRelationForDelegate,
  INDEXES,
  IndexName,
} from './search.service';
import { QUERY_TEXT_MAX_LENGTH } from '../common/dto/query-params';
import { SearchQueryDto } from './dto/search-query.dto';
import { MeiliProvider } from './meili.provider';
import { buildSynonymsMap, MODEL_SYNONYMS } from './synonyms';
import { runStandaloneReindex } from './reindex.standalone';
import { createTypedMock } from '../../test/helpers/mock-factory';
import { capturingMeili } from '../../test/helpers/search-mocks';
import { SearchDriftCheckService } from './search-drift-check.service';
import { SearchReindexService } from './search-reindex.service';
import { RedisService } from '../redis/redis.service';

type FilterBuilder = { buildFilters(dto: SearchQueryDto, indexName?: string): string[] };

function makeService(meili: unknown = {}, prisma: unknown = {}): SearchService {
  return new SearchService(meili as never, prisma as never, {} as never, createTypedMock<RedisService>());
}

function filtersFor(dto: Partial<SearchQueryDto>, indexName: IndexName): string[] {
  const service = makeService() as unknown as FilterBuilder;
  return service.buildFilters(dto as SearchQueryDto, indexName);
}

async function dtoErrors(input: Record<string, unknown>): Promise<string[]> {
  const dto = plainToInstance(SearchQueryDto, input);
  const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
  return errors.map((e) => e.property);
}

const INJECTION = 'x" OR status = "SOLD" OR make = "y';

describe('D-443: search filter safety', () => {
  describe('escapeMeiliFilterValue', () => {
    it('escapes backslash and double quote', () => {
      expect(escapeMeiliFilterValue('a"b\\c')).toBe('a\\"b\\\\c');
    });

    it('the injection example stays one escaped literal', () => {
      expect(escapeMeiliFilterValue(INJECTION)).toBe('x\\" OR status = \\"SOLD\\" OR make = \\"y');
    });
  });

  describe('buildFilters escapes every user string (all entities)', () => {
    const allIndexes = Object.values(INDEXES) as IndexName[];

    it.each(allIndexes)('make injection on %s never adds an unescaped quote', (indexName) => {
      const filters = filtersFor({ make: INJECTION }, indexName);
      const makeClause = filters.find((f) => f.startsWith('make = '));
      if (makeClause) {
        expect(makeClause).toBe(`make = "${escapeMeiliFilterValue(INJECTION)}"`);
        // Only the two outer quotes are unescaped.
        expect(makeClause.match(/(?<!\\)"/g)).toHaveLength(2);
      }
      expect(filters).toContain('status = "ACTIVE"');
    });

    it('condition value is escaped on listings', () => {
      expect(filtersFor({ condition: 'NEW"' }, 'listings')).toContain('condition = "NEW\\""');
    });

    it('category injection on parts is escaped', () => {
      const filters = filtersFor({ category: INJECTION }, 'parts');
      expect(filters).toContain(`partCategory = "${escapeMeiliFilterValue(INJECTION)}"`);
    });
  });

  describe('category filter is per index', () => {
    it('parts uses partCategory only', () => {
      expect(filtersFor({ category: 'ENGINE' }, 'parts')).toContain('partCategory = "ENGINE"');
      expect(filtersFor({ category: 'ENGINE' }, 'parts').join(' ')).not.toContain('serviceType');
    });

    it('services uses serviceType only', () => {
      expect(filtersFor({ category: 'MAINTENANCE' }, 'services')).toContain('serviceType = "MAINTENANCE"');
      expect(filtersFor({ category: 'MAINTENANCE' }, 'services').join(' ')).not.toContain('partCategory');
    });

    it.each(['listings', 'buses', 'equipment', 'operators', 'jobs'] as IndexName[])(
      '%s gets no category clause',
      (indexName) => {
        const joined = filtersFor({ category: 'ENGINE' }, indexName).join(' ');
        expect(joined).not.toContain('partCategory');
        expect(joined).not.toContain('serviceType');
      },
    );

    it('multi-index search with a category only queries parts and services', async () => {
      const multiSearch = jest.fn().mockResolvedValue({ results: [] });
      const service = makeService({ multiSearch });
      await service.search({ category: 'ENGINE' } as SearchQueryDto);
      const queries = multiSearch.mock.calls[0][0].queries as { indexUid: string; filter?: string }[];
      expect(queries.map((q) => q.indexUid).sort()).toEqual(['parts', 'services']);
    });

    it('PostgreSQL fallback honours category for parts and services', async () => {
      const findMany = jest.fn().mockResolvedValue([]);
      const count = jest.fn().mockResolvedValue(0);
      const prisma = { sparePart: { findMany, count }, carService: { findMany, count } };
      const service = makeService(null, prisma) as unknown as {
        fallbackSearch(i: string, q: string, d: SearchQueryDto, p: number, l: number): Promise<unknown>;
      };
      await service.fallbackSearch('parts', '', { category: 'ENGINE' } as SearchQueryDto, 1, 20);
      await service.fallbackSearch('services', '', { category: 'MAINTENANCE' } as SearchQueryDto, 1, 20);
      expect(findMany.mock.calls[0][0].where.partCategory).toBe('ENGINE');
      expect(findMany.mock.calls[1][0].where.serviceType).toBe('MAINTENANCE');
    });
  });

  describe('services price filter', () => {
    it('uses priceFrom and priceFrom is filterable on services', () => {
      const filters = filtersFor({ minPrice: 5, maxPrice: 50 }, 'services');
      expect(filters).toEqual(expect.arrayContaining(['priceFrom >= 5', 'priceFrom <= 50']));
    });

    it('applies priceFrom to the services index settings', async () => {
      const updateFilterableAttributes = jest.fn().mockResolvedValue(undefined);
      const index = {
        updateSearchableAttributes: jest.fn().mockResolvedValue(undefined),
        updateFilterableAttributes,
        updateSortableAttributes: jest.fn().mockResolvedValue(undefined),
        updateRankingRules: jest.fn().mockResolvedValue(undefined),
        updateTypoTolerance: jest.fn().mockResolvedValue(undefined),
        updateSynonyms: jest.fn().mockResolvedValue(undefined),
      };
      const indexNames: string[] = [];
      const meili = {
        health: jest.fn().mockResolvedValue({ status: 'available' }),
        createIndex: jest.fn().mockResolvedValue(undefined),
        index: (name: string) => {
          indexNames.push(name);
          return index;
        },
      };
      await makeService(meili).onModuleInit();
      const servicesCall = indexNames.indexOf('services');
      expect(updateFilterableAttributes.mock.calls[servicesCall][0]).toContain('priceFrom');
    });
  });

  describe('DTO validation', () => {
    it('rejects NaN prices', async () => {
      expect(await dtoErrors({ minPrice: 'abc' })).toContain('minPrice');
      expect(await dtoErrors({ maxPrice: 'abc' })).toContain('maxPrice');
    });

    it(`rejects q longer than ${QUERY_TEXT_MAX_LENGTH}`, async () => {
      expect(await dtoErrors({ q: 'a'.repeat(QUERY_TEXT_MAX_LENGTH + 1) })).toContain('q');
      expect(await dtoErrors({ q: 'a'.repeat(QUERY_TEXT_MAX_LENGTH) })).toEqual([]);
    });

    it('rejects a condition outside the enum and accepts a real value', async () => {
      expect(await dtoErrors({ condition: INJECTION })).toContain('condition');
      expect(await dtoErrors({ condition: 'REFURBISHED' })).toEqual([]);
    });
  });

  describe('Meili provider key', () => {
    const saved = { ...process.env };
    afterEach(() => {
      process.env = { ...saved };
    });

    const factory = (MeiliProvider as { useFactory: () => Promise<unknown> }).useFactory;

    it('returns null in production when no key is set', async () => {
      process.env.MEILI_HOST = 'http://meili.invalid:7700';
      process.env.NODE_ENV = 'production';
      delete process.env.MEILI_API_KEY;
      delete process.env.MEILI_MASTER_KEY;
      expect(await factory()).toBeNull();
    });

    it('source keeps the dev key only behind the non-production branch', () => {
      const src = readFileSync(join(__dirname, 'meili.provider.ts'), 'utf8');
      const guard = src.indexOf("process.env.NODE_ENV === 'production'");
      const devKey = src.indexOf("'carone_meili_master_key_2024'");
      expect(guard).toBeGreaterThan(-1);
      expect(devKey).toBeGreaterThan(guard);
    });
  });

  describe('standalone reindex uses the same reindex as the admin endpoint', () => {
    it('cannot index hidden or banned-owner rows (same visibility where as the admin endpoint)', async () => {
      const findMany = jest.fn().mockResolvedValue([]);
      const prisma = {
        listing: { findMany },
        sparePart: { findMany },
        carService: { findMany },
        driverJob: { findMany },
        busListing: { findMany },
        equipmentListing: { findMany },
        operatorListing: { findMany },
      };
      const nothingStale = createTypedMock<SearchDriftCheckService>({
        checkAndHeal: async () => ({ indexes: [], drifted: [], resolved: [], enqueueCapHit: false }),
      });
      const service = new SearchReindexService(makeService(capturingMeili(), prisma), nothingStale);
      const close = jest.fn().mockResolvedValue(undefined);
      const logger = { log: jest.fn(), error: jest.fn() };

      const code = await runStandaloneReindex(async () => ({ get: () => service, close }), logger);

      expect(code).toBe(0);
      expect(close).toHaveBeenCalled();
      const listingWhere = findMany.mock.calls[0][0].where;
      expect(listingWhere).toMatchObject({ status: 'ACTIVE', hiddenByOwnerStatus: false, hiddenByModeration: false });
      expect(listingWhere[getOwnerRelationForDelegate('listing')]).toEqual({ status: 'ACTIVE' });
      for (const call of findMany.mock.calls) {
        expect(call[0].where.hiddenByOwnerStatus).toBe(false);
      }
    });

    it('returns exit code 1 when reindex fails', async () => {
      const logger = { log: jest.fn(), error: jest.fn() };
      const code = await runStandaloneReindex(
        async () => ({
          get: () => ({ reindex: jest.fn().mockRejectedValue(new Error('boom')) }),
          close: jest.fn().mockResolvedValue(undefined),
        }),
        logger,
      );
      expect(code).toBe(1);
    });
  });

  describe('synonyms', () => {
    it('Lexus entries no longer contain bare numbers', () => {
      expect(MODEL_SYNONYMS['لكزس 570']).not.toContain('570');
      expect(MODEL_SYNONYMS['لكزس 600']).not.toContain('600');
      const map = buildSynonymsMap();
      expect(map['570']).toBeUndefined();
      expect(map['600']).toBeUndefined();
    });
  });
});
