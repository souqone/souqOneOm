import { BadRequestException, Logger } from '@nestjs/common';
import { createAppValidationPipe } from '../common/pipes/validation-field-errors';
import { ENTITY_TYPES, EntityType } from '../common/constants/entity-types.constants';
import { SearchQueryDto, AutocompleteQueryDto } from './dto/search-query.dto';
import { SearchService, FILTER_SUPPORT, SECTION_LIMIT_DEFAULT, SECTION_LIMIT_MAX } from './search.service';
import { SearchSyncWorker } from './search-sync.worker';
import {
  ACTIVE_FILTER,
  INDEXES,
  INDEX_TO_DELEGATE,
  IndexName,
  SEARCHABLE_INDEXES,
  SearchableIndex,
  VISIBILITY_FLAGS,
  VisibilityRow,
  buildVisibleWhere,
  getOwnerRelationForDelegate,
  isVisibleForSearch,
} from './search-visibility';
import { createMockPrisma } from '../../test/helpers/mock-factory';
import { noKnownMake, sectionsPrisma } from '../../test/helpers/search-mocks';
import { PrismaService } from '../prisma/prisma.service';
import { nobodyLive } from '../../test/helpers/operator-live';

type Query = { indexUid: string; filter?: string; limit?: number };

function meiliMock(totalPerIndex = 7) {
  return {
    multiSearch: jest.fn(async ({ queries }: { queries: Query[] }) => ({
      results: queries.map((q) => ({
        indexUid: q.indexUid,
        hits: [{ id: `${q.indexUid}-1`, title: `title ${q.indexUid}` }],
        estimatedTotalHits: totalPerIndex,
        processingTimeMs: 3,
      })),
    })),
    index: jest.fn(() => ({ search: jest.fn(async () => ({ hits: [], estimatedTotalHits: 0, processingTimeMs: 1 })) })),
  };
}

function prismaMock() {
  const delegate = () => ({ findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) });
  return {
    listing: delegate(),
    sparePart: delegate(),
    carService: delegate(),
    driverJob: delegate(),
    busListing: delegate(),
    equipmentListing: delegate(),
    operatorListing: delegate(),
  };
}

const pipe = createAppValidationPipe();
const validateQuery = (metatype: new () => object, value: Record<string, unknown>) =>
  pipe.transform(value, { type: 'query', metatype });

const queriedIndexes = (meili: ReturnType<typeof meiliMock>) =>
  (meili.multiSearch.mock.calls[0][0].queries as Query[]).map((q) => q.indexUid);

/** Nobody is connected. */

describe('D-452 commit 1: search safety and correctness', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  describe('(a) jobs are never searched', () => {
    it('SEARCHABLE_INDEXES has the 6 verticals and no jobs', () => {
      expect([...SEARCHABLE_INDEXES].sort()).toEqual(['buses', 'equipment', 'listings', 'operators', 'parts', 'services']);
    });

    it('legacy "all" does not query jobs', async () => {
      const meili = meiliMock();
      await new SearchService(meili, prismaMock() as never, {} as never, nobodyLive).search({ q: 'x' });
      expect(queriedIndexes(meili)).not.toContain(INDEXES.JOBS);
      expect(queriedIndexes(meili)).toHaveLength(6);
    });

    it('category mode queries only parts and services', async () => {
      const meili = meiliMock();
      await new SearchService(meili, prismaMock() as never, {} as never, nobodyLive).search({ q: 'x', category: 'ENGINE' });
      expect(queriedIndexes(meili)).toEqual(['parts', 'services']);
    });

    it('view=sections does not query jobs', async () => {
      const service = new SearchService(null, sectionsPrisma().prisma, noKnownMake, nobodyLive);
      const { sections } = (await service.search({ view: 'sections' })) as { sections: { entityType: string }[] };
      expect(sections.map((s) => s.entityType)).toEqual([...SEARCHABLE_INDEXES]);
    });

    it('autocomplete (Meili) does not query jobs', async () => {
      const meili = meiliMock();
      await new SearchService(meili, prismaMock() as never, {} as never, nobodyLive).autocomplete('x', 8);
      expect(queriedIndexes(meili)).not.toContain(INDEXES.JOBS);
    });

    it('autocomplete fallback (Meili down) does not read driverJob', async () => {
      const prisma = prismaMock();
      await new SearchService(null, prisma as never, {} as never, nobodyLive).autocomplete('x', 8);
      expect(prisma.driverJob.findMany).not.toHaveBeenCalled();
      expect(prisma.listing.findMany).toHaveBeenCalled();
    });

    it('entityType=jobs is rejected with 400 by the real validation pipe', async () => {
      await expect(validateQuery(SearchQueryDto, { entityType: 'jobs' })).rejects.toBeInstanceOf(BadRequestException);
      await expect(validateQuery(SearchQueryDto, { entityType: 'parts' })).resolves.toMatchObject({ entityType: 'parts' });
    });
  });

  describe('(b) autocomplete carries ACTIVE_FILTER', () => {
    it('every autocomplete query has filter status = "ACTIVE"', async () => {
      const meili = meiliMock();
      await new SearchService(meili, prismaMock() as never, {} as never, nobodyLive).autocomplete('x', 8);
      const queries = meili.multiSearch.mock.calls[0][0].queries as Query[];
      expect(queries.every((q) => q.filter === ACTIVE_FILTER)).toBe(true);
      expect(ACTIVE_FILTER).toBe('status = "ACTIVE"');
    });

    it('every search query ends with ACTIVE_FILTER', async () => {
      const meili = meiliMock();
      await new SearchService(meili, prismaMock() as never, {} as never, nobodyLive).search({ q: 'x', minPrice: 5 });
      const queries = meili.multiSearch.mock.calls[0][0].queries as Query[];
      expect(queries.every((q) => q.filter?.endsWith(ACTIVE_FILTER))).toBe(true);
    });
  });

  describe('autocomplete inside one section', () => {
    it('asks that index alone, for as many suggestions as were asked for', async () => {
      const meili = meiliMock();
      await new SearchService(meili, prismaMock() as never, {} as never, nobodyLive).autocomplete('x', 8, undefined, 'parts');
      expect(queriedIndexes(meili)).toEqual(['parts']);
      expect((meili.multiSearch.mock.calls[0][0].queries as Query[])[0].limit).toBe(9);
    });
  });

  describe('(c) worker removes non-ACTIVE rows instead of indexing them', () => {
    const VERTICALS: [EntityType, SearchableIndex, string][] = [
      [ENTITY_TYPES.LISTING, INDEXES.LISTINGS, 'sellerId'],
      [ENTITY_TYPES.SPARE_PART, INDEXES.PARTS, 'sellerId'],
      [ENTITY_TYPES.CAR_SERVICE, INDEXES.SERVICES, 'userId'],
      [ENTITY_TYPES.BUS_LISTING, INDEXES.BUSES, 'userId'],
      [ENTITY_TYPES.EQUIPMENT_LISTING, INDEXES.EQUIPMENT, 'userId'],
      [ENTITY_TYPES.OPERATOR_LISTING, INDEXES.OPERATORS, 'userId'],
    ];
    const cases = VERTICALS.flatMap((v) => (['SOLD', 'DRAFT'] as const).map((status) => [...v, status] as const));

    it.each(cases)('%s (%s) with status %s is removed, not indexed', async (entityType, index, ownerField, status) => {
      const row = {
        id: 'r1',
        status,
        [ownerField]: 'u1',
        hiddenByOwnerStatus: false,
        hiddenByModeration: false,
        deletedAt: null,
        images: [],
        createdAt: new Date(),
      };
      const prisma = {
        ...prismaMock(),
        [INDEX_TO_DELEGATE[index]]: { findUnique: jest.fn().mockResolvedValue(row) },
        user: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) },
      };
      const search = { indexDocumentOrThrow: jest.fn(), removeDocumentOrThrow: jest.fn() };
      await new SearchSyncWorker(prisma as never, search as never).handleSync({
        data: { entityType, entityId: 'r1', action: 'UPSERT' },
      } as never);
      expect(search.removeDocumentOrThrow).toHaveBeenCalledWith(index, 'r1');
      expect(search.indexDocumentOrThrow).not.toHaveBeenCalled();
    });
  });

  describe('(d) fallback never returns private columns', () => {
    const FORBIDDEN = [
      'sellerId', 'userId', 'latitude', 'longitude', 'contactPhone', 'whatsapp', 'contactEmail',
      'moderationReason', 'moderatedById', 'address',
    ];

    it.each([...SEARCHABLE_INDEXES])('%s fallback hit has only whitelisted fields', async (index) => {
      const row: Record<string, unknown> = {
        id: 'r1', title: 'T', description: 'D', status: 'ACTIVE', createdAt: new Date(1000),
        images: [{ url: 'https://img/1.jpg' }], specializations: [], equipmentTypes: [], operatorType: 'DRIVER',
        user: { displayName: 'سالم' },
      };
      for (const f of FORBIDDEN) row[f] = `secret-${f}`;
      const prisma = prismaMock();
      const delegate = prisma[INDEX_TO_DELEGATE[index] as keyof typeof prisma];
      delegate.findMany.mockResolvedValue([row]);
      delegate.count.mockResolvedValue(1);
      const meili = { index: () => ({ search: jest.fn().mockRejectedValue(new Error('down')) }) };
      const result = await new SearchService(meili, createMockPrisma<PrismaService>(prisma), noKnownMake, nobodyLive).search({ q: 'T', entityType: index });
      const items = (result as { items: Record<string, unknown>[] }).items;
      expect(items).toHaveLength(1);
      for (const f of FORBIDDEN) expect(items[0]).not.toHaveProperty(f);
      expect(items[0]).toMatchObject({ id: 'r1', title: 'T', _entityType: index, createdAt: 1000 });
      // The where clause is the shared visibility rule (fixes the missing deletedAt on parts/services).
      expect(delegate.findMany.mock.calls[0][0].where).toMatchObject(buildVisibleWhere(index));
    });
  });

  describe('(e) filters an index does not support drop it from "all"', () => {
    it('condition drops services and operators', async () => {
      const meili = meiliMock();
      await new SearchService(meili, prismaMock() as never, {} as never, nobodyLive).search({ q: 'x', condition: 'USED' });
      expect(queriedIndexes(meili).sort()).toEqual(['buses', 'equipment', 'listings', 'parts']);
    });

    it('the table is derived from the index configs', () => {
      expect(FILTER_SUPPORT.services.priceField).toBe('priceFrom');
      expect(FILTER_SUPPORT.operators.priceField).toBe('dailyRate');
      expect(FILTER_SUPPORT.buses.condition).toBe(true);
      expect(FILTER_SUPPORT.operators.condition).toBe(false);
      expect(FILTER_SUPPORT.parts.category).toBe('partCategory');
    });

    it('single index with an unsupported filter: filter ignored, index still searched (as before)', async () => {
      const search = jest.fn(async () => ({ hits: [], estimatedTotalHits: 0, processingTimeMs: 1 }));
      const meili = { index: jest.fn(() => ({ search })) };
      await new SearchService(meili, prismaMock() as never, {} as never, nobodyLive).search({ entityType: 'services', condition: 'USED' });
      expect(meili.index).toHaveBeenCalledWith('services');
      const firstCall = search.mock.calls[0] as unknown as [string, { filter: string }];
      expect(firstCall[1].filter).toBe(ACTIVE_FILTER);
    });
  });

  describe('(f) view=sections', () => {
    it('returns one section per index with its own total, default limit 6', async () => {
      const { prisma, asked } = sectionsPrisma([], 42);
      const result = await new SearchService(null, prisma, noKnownMake, nobodyLive).search({ view: 'sections' });
      expect(Object.keys(result).sort()).toEqual(['meta', 'sections']);
      const { sections } = result as { sections: { entityType: string; total: number }[] };
      expect(sections.map((s) => s.entityType)).toEqual([...SEARCHABLE_INDEXES]);
      expect(sections.every((s) => s.total === 42)).toBe(true);
      expect(SEARCHABLE_INDEXES.map((index) => asked(index).take)).toEqual(SEARCHABLE_INDEXES.map(() => SECTION_LIMIT_DEFAULT));
    });

    it('per-section limit is capped at 20', async () => {
      const { prisma, asked } = sectionsPrisma();
      await new SearchService(null, prisma, noKnownMake, nobodyLive).search({ view: 'sections', limit: 50 });
      expect(SEARCHABLE_INDEXES.map((index) => asked(index).take)).toEqual(SEARCHABLE_INDEXES.map(() => SECTION_LIMIT_MAX));
    });

    it('a condition or a category of another section matches none of its ads, instead of failing', async () => {
      const { prisma, asked } = sectionsPrisma();
      const service = new SearchService(null, prisma, noKnownMake, nobodyLive);
      await service.search({ view: 'sections', condition: 'REFURBISHED' });
      expect(asked('listings').where.condition).toEqual({ in: [] });
      expect(asked('parts').where.condition).toEqual({ in: ['REFURBISHED'] });

      const byCategory = sectionsPrisma();
      await new SearchService(null, byCategory.prisma, noKnownMake, nobodyLive).search({ view: 'sections', category: 'ENGINE' });
      expect(byCategory.asked('parts').where.partCategory).toEqual({ in: ['ENGINE'] });
      expect(byCategory.asked('services').where.serviceType).toEqual({ in: [] });
    });

    it('«used» in «all» is every condition but new for the cars, and the word itself elsewhere', async () => {
      const { prisma, asked } = sectionsPrisma();
      await new SearchService(null, prisma, noKnownMake, nobodyLive).search({ view: 'sections', condition: 'USED' });
      expect(asked('listings').where.condition).toEqual({ in: ['USED', 'LIKE_NEW', 'GOOD', 'FAIR', 'POOR'] });
      expect(asked('buses').where.condition).toEqual({ in: ['USED'] });
      expect(asked('equipment').where.condition).toEqual({ in: ['USED'] });
    });

    it('without view the legacy { items, meta } shape is kept (limit default 20)', async () => {
      const meili = meiliMock();
      const result = await new SearchService(meili, prismaMock() as never, {} as never, nobodyLive).search({ q: 'x' });
      expect(Object.keys(result).sort()).toEqual(['items', 'meta']);
      expect((result as { meta: { limit: number } }).meta.limit).toBe(20);
    });

    it('view is accepted by the pipe; any other value is 400', async () => {
      await expect(validateQuery(SearchQueryDto, { view: 'sections' })).resolves.toMatchObject({ view: 'sections' });
      await expect(validateQuery(SearchQueryDto, { view: 'grid' })).rejects.toBeInstanceOf(BadRequestException);
      await expect(validateQuery(AutocompleteQueryDto, { q: 'x', view: 'sections' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  describe('(g) isVisibleForSearch and buildVisibleWhere agree', () => {
    /** Tiny evaluator of the where built by buildVisibleWhere, against one row + owner status. */
    function matchesWhere(index: IndexName, row: VisibilityRow, ownerStatus: string): boolean {
      const ownerRel = getOwnerRelationForDelegate(INDEX_TO_DELEGATE[index]);
      return Object.entries(buildVisibleWhere(index)).every(([key, expected]) => {
        if (key === ownerRel) return (expected as { status: string }).status === ownerStatus;
        const actual = (row as unknown as Record<string, unknown>)[key] ?? null;
        return actual === expected;
      });
    }

    const base: VisibilityRow = { status: 'ACTIVE', hiddenByOwnerStatus: false, hiddenByModeration: false, deletedAt: null };
    const FIXTURES: [string, VisibilityRow, string][] = [
      ['visible', base, 'ACTIVE'],
      ['SOLD', { ...base, status: 'SOLD' }, 'ACTIVE'],
      ['DRAFT', { ...base, status: 'DRAFT' }, 'ACTIVE'],
      ['soft-deleted', { ...base, deletedAt: new Date() }, 'ACTIVE'],
      ['hidden by owner status', { ...base, hiddenByOwnerStatus: true }, 'ACTIVE'],
      ['hidden by moderation', { ...base, hiddenByModeration: true }, 'ACTIVE'],
      ['owner banned', base, 'BANNED'],
    ];
    const ALL_INDEXES = Object.values(INDEXES);
    const cases = ALL_INDEXES.flatMap((index) => FIXTURES.map(([name, row, owner]) => [index, name, row, owner] as const));

    it.each(cases)('%s / %s', (index, _name, row, owner) => {
      // Columns a model does not have are dropped from the row (the DB cannot hold them).
      const flags = VISIBILITY_FLAGS[index];
      const modelRow: VisibilityRow = {
        status: row.status,
        hiddenByOwnerStatus: row.hiddenByOwnerStatus,
        ...(flags.softDelete ? { deletedAt: row.deletedAt } : {}),
        ...(flags.moderation ? { hiddenByModeration: row.hiddenByModeration } : {}),
      };
      expect(isVisibleForSearch(index, modelRow, owner)).toBe(matchesWhere(index, modelRow, owner));
    });
  });
});
