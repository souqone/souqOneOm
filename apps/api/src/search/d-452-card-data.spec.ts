import { BadRequestException, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createAppValidationPipe } from '../common/pipes/validation-field-errors';
import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { SearchQueryDto } from './dto/search-query.dto';
import { SearchService, buildBlockedOwnersFilter } from './search.service';
import { SearchSyncWorker } from './search-sync.worker';
import { INDEX_TO_DELEGATE, INDEX_TO_ENTITY_TYPE, SEARCHABLE_INDEXES, SearchableIndex } from './search-visibility';
import { buildSearchDocument, searchSyncOutboxData, stripServerOnlyFields } from './search-documents';
import { UploadImageManagerService } from '../uploads/upload-image-manager.service';
import { ServicesService } from '../services/services.service';
import { UpdateServiceDto } from '../services/dto/update-service.dto';
import { PrismaService } from '../prisma/prisma.service';
import { partialDto } from '../../test/helpers/dto-builders';
import { createMockPrisma, createTypedMock } from '../../test/helpers/mock-factory';
import { capturingMeili, noKnownMake, prismaWhereVisible } from '../../test/helpers/search-mocks';
import { PaymentsCronService } from '../payments/payments-cron.service';
import { PaymentActivationService } from '../payments/payment-activation.service';
import { UserBlocksService } from '../moderation/user-blocks.service';
import { OperatorLiveService } from '../operators/operator-live.service';
import { nobodyLive } from '../../test/helpers/operator-live';
import { mockStoredFiles } from '../../test/helpers/stored-files';

const FORBIDDEN = [
  'sellerId', 'userId', 'ownerId', 'latitude', 'longitude', 'contactPhone', 'whatsapp', 'contactEmail',
  'moderationReason', 'moderatedById', 'address',
];

const dec = (v: string) => new Prisma.Decimal(v);
const CREATED = new Date('2026-12-01T10:00:00Z');
const LOCATION = {
  governorateId: 3, wilayaId: 31,
  governorateRef: { id: 3, nameAr: 'مسقط' }, wilayaRef: { id: 31, nameAr: 'بوشر' },
};
const MEDIA = { images: [{ url: 'https://img/first.jpg' }], _count: { images: 4 } };
const VISIBLE = { status: 'ACTIVE', hiddenByOwnerStatus: false, hiddenByModeration: false, deletedAt: null };
/** Private columns every fixture carries: none may reach a document. */
const PRIVATE = {
  latitude: 23.5, longitude: 58.4, contactPhone: '+96890000000', whatsapp: '+96890000000',
  contactEmail: 'owner@example.test', moderationReason: 'x', moderatedById: 'admin-1', address: 'street 1',
};
const BASE = { slug: 's', description: 'd', currency: 'OMR', createdAt: CREATED, viewCount: 9, ...VISIBLE, ...PRIVATE };

const FIXTURES: Record<SearchableIndex, Record<string, unknown>> = {
  listings: {
    ...BASE, ...LOCATION, ...MEDIA, id: 'l1', title: 'Camry', sellerId: 'owner-1', seller: { isVerified: true },
    make: 'Toyota', model: 'Camry', year: 2020, mileage: 50000, fuelType: 'PETROL', transmission: 'AUTOMATIC',
    condition: 'USED', dealType: 'RENTAL', price: dec('0'), dailyPrice: dec('15.5'), monthlyPrice: dec('300'),
    isPriceNegotiable: true, withDriver: true, isPremium: false,
  },
  parts: {
    ...BASE, ...LOCATION, ...MEDIA, id: 'p1', title: 'Pump', sellerId: 'owner-1', seller: { isVerified: false },
    partCategory: 'ENGINE', condition: 'NEW', partNumber: 'PN-1', compatibleMakes: ['Toyota'],
    compatibleModels: ['Camry'], yearFrom: 2015, yearTo: 2020, price: dec('40'), isPriceNegotiable: true,
    isOriginal: true, hasWarranty: true, warrantyDuration: '6m', quantity: 2, compatibleVehicleTypes: ['CAR'],
  },
  services: {
    ...BASE, ...LOCATION, ...MEDIA, id: 's1', title: 'Wash', userId: 'owner-1', user: { isVerified: true },
    serviceType: 'WASH', providerName: 'Shop', providerType: 'COMPANY', priceFrom: dec('5'), isHomeService: true,
    workingHoursOpen: '08:00', workingHoursClose: '22:00', workingDays: ['SAT', 'SUN'],
  },
  buses: {
    ...BASE, ...LOCATION, ...MEDIA, id: 'b1', title: 'Coaster', userId: 'owner-1', user: { isVerified: false },
    dealType: 'RENTAL', hasContract: false, busType: 'COASTER', make: 'Toyota', model: 'Coaster', year: 2018, condition: 'USED',
    mileage: 120000, transmission: 'MANUAL', capacity: 30, price: null, dailyPrice: dec('60'), monthlyPrice: dec('1200'),
    isPriceNegotiable: false, withDriver: true, isPremium: true,
  },
  equipment: {
    ...BASE, ...LOCATION, ...MEDIA, id: 'e1', title: 'Loader', userId: 'owner-1', user: { isVerified: true },
    equipmentType: 'LOADER', dealType: 'WANTED', make: 'CAT', model: '950', year: 2012, condition: 'USED',
    hoursUsed: 8000, price: null, dailyPrice: null, monthlyPrice: null, budgetMin: dec('1000'), budgetMax: dec('5000'),
    isPriceNegotiable: true, isPremium: false,
  },
  operators: {
    ...BASE, ...LOCATION, id: 'o1', title: 'Driver', userId: 'owner-1', operatorType: 'DRIVER', specializations: ['حفر'], equipmentTypes: ['EXCAVATOR'], certifications: ['رخصة رافعة'], whatsappEnabled: true, experienceYears: 7,
    dailyRate: dec('25'), hourlyRate: null, isPriceNegotiable: false, profileImageUrl: 'https://img/p.jpg',
    user: { displayName: 'Ali', avatarUrl: 'https://img/a.jpg', isVerified: true },
  },
};

/** Minimum card fields per vertical (report 920 / D-452 requirement 8). */
const MIN_FIELDS: Record<SearchableIndex, string[]> = {
  listings: ['dailyPrice', 'monthlyPrice', 'withDriver', 'isPriceNegotiable', 'seller', 'images', 'imageUrl', '_count'],
  parts: ['compatibleModels', 'yearFrom', 'yearTo', 'isPriceNegotiable', 'seller', 'images', 'imageUrl', '_count'],
  services: ['images', 'imageUrl', '_count', 'user', 'workingHoursOpen', 'workingHoursClose', 'workingDays'],
  buses: ['dealType', 'hasContract', 'dailyPrice', 'monthlyPrice', 'mileage', 'transmission', 'condition', 'isPriceNegotiable',
    'user', 'images', 'imageUrl', '_count'],
  equipment: ['year', 'hoursUsed', 'budgetMin', 'budgetMax', 'isPriceNegotiable', 'user', 'images', 'imageUrl', '_count'],
  operators: ['profileImageUrl', 'experienceYears', 'isPriceNegotiable', 'user', 'equipmentTypes', 'certifications', 'whatsappEnabled'],
};

function prismaWith(index: SearchableIndex, row: Record<string, unknown>) {
  const empty = () => ({ findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) });
  const mock: Record<string, unknown> = {};
  for (const i of SEARCHABLE_INDEXES) mock[INDEX_TO_DELEGATE[i]] = empty();
  mock.driverJob = empty();
  mock[INDEX_TO_DELEGATE[index]] = {
    findUnique: jest.fn().mockResolvedValue(row),
    findMany: jest.fn().mockResolvedValue([row]),
    count: jest.fn().mockResolvedValue(1),
  };
  mock.user = { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) };
  return mock;
}

describe('D-452 commit 2: card data, change propagation, per-viewer', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  describe('(a) worker and reindex produce byte-identical documents', () => {
    it.each([...SEARCHABLE_INDEXES])('%s', async (index) => {
      const row = FIXTURES[index];

      const workerMeili = capturingMeili();
      const workerSearch = new SearchService(workerMeili, prismaWith(index, row) as never, {} as never, createTypedMock<OperatorLiveService>());
      await new SearchSyncWorker(prismaWith(index, row) as never, workerSearch).handleSync({
        data: { entityType: INDEX_TO_ENTITY_TYPE[index], entityId: row.id, action: 'UPSERT' },
      } as never);

      const reindexMeili = capturingMeili();
      await new SearchService(reindexMeili, prismaWith(index, row) as never, {} as never, createTypedMock<OperatorLiveService>()).reindexAll();

      expect(workerMeili.added[index]).toHaveLength(1);
      expect(JSON.stringify(workerMeili.added[index][0])).toBe(JSON.stringify(reindexMeili.added[index][0]));
    });
  });

  describe('(b) minimum card fields per vertical', () => {
    it.each([...SEARCHABLE_INDEXES])('%s has its minimum fields + location names', (index) => {
      const doc = buildSearchDocument(index, FIXTURES[index]);
      for (const field of [...MIN_FIELDS[index], 'governorateRef', 'wilayaRef']) {
        expect(doc).toHaveProperty(field);
        expect(doc[field]).not.toBeUndefined();
      }
      expect(doc.governorateRef).toEqual({ id: 3, nameAr: 'مسقط' });
      expect(doc.createdAt).toBe(CREATED.getTime());
    });

    it('decimals become numbers and the first image is shaped for the card mappers', () => {
      const doc = buildSearchDocument('listings', FIXTURES.listings);
      expect(doc.dailyPrice).toBe(15.5);
      expect(doc.images).toEqual([{ url: 'https://img/first.jpg' }]);
      expect(doc._count).toEqual({ images: 4 });
      expect(buildSearchDocument('operators', FIXTURES.operators).user).toEqual({
        displayName: 'Ali', avatarUrl: 'https://img/a.jpg', isVerified: true,
      });
    });
  });

  describe('(c) no forbidden field in any response', () => {
    it.each([...SEARCHABLE_INDEXES])('%s document carries ownerId only for the server', (index) => {
      const doc = buildSearchDocument(index, FIXTURES[index]);
      expect(doc.ownerId).toBe('owner-1');
      const response = stripServerOnlyFields(doc);
      for (const f of FORBIDDEN) expect(response).not.toHaveProperty(f);
    });

    it('search (Meili hits), sections and fallback strip ownerId', async () => {
      const hit = { id: 'h1', title: 't', ownerId: 'owner-1' };
      const meili = {
        multiSearch: jest.fn(async ({ queries }: { queries: { indexUid: string }[] }) => ({
          results: queries.map((q) => ({ indexUid: q.indexUid, hits: [hit], estimatedTotalHits: 1, processingTimeMs: 1 })),
        })),
        index: () => ({ search: jest.fn().mockRejectedValue(new Error('down')) }),
      };
      const service = new SearchService(meili, createMockPrisma<PrismaService>(prismaWith('parts', FIXTURES.parts)), noKnownMake, nobodyLive);
      const legacy = (await service.search({ q: 't' })) as { items: Record<string, unknown>[] };
      const sections = (await service.search({ view: 'sections' })) as { sections: { items: Record<string, unknown>[] }[] };
      const fallback = (await service.search({ q: 't', entityType: 'parts' })) as { items: Record<string, unknown>[] };
      const all = [...legacy.items, ...sections.sections.flatMap((s) => s.items), ...fallback.items];
      expect(fallback.items).toHaveLength(1);
      for (const item of all) for (const f of FORBIDDEN) expect(item).not.toHaveProperty(f);
    });

    it('autocomplete returns only id, title, highlighted, entityType', async () => {
      const meili = {
        multiSearch: jest.fn(async () => ({
          results: [{ indexUid: 'parts', hits: [{ id: 'p1', title: 'Pump', ownerId: 'owner-1', _formatted: { title: 'Pump' } }] }],
        })),
      };
      const result = await new SearchService(meili, prismaWith('parts', FIXTURES.parts) as never, {} as never, createTypedMock<OperatorLiveService>()).autocomplete('pu');
      expect(Object.keys(result[0]).sort()).toEqual(['entityType', 'highlighted', 'id', 'title']);
    });
  });

  describe('(d) per-viewer: blocked owners and isOwn', () => {
    type Q = { indexUid: string; filter?: string };
    const meiliEcho = () => ({
      multiSearch: jest.fn(async ({ queries }: { queries: Q[] }) => ({
        results: queries.map((q) => ({
          indexUid: q.indexUid,
          hits: [{ id: `${q.indexUid}-mine`, title: 'a', ownerId: 'viewer-1' }, { id: `${q.indexUid}-x`, title: 'b', ownerId: 'other' }],
          estimatedTotalHits: 2,
        })),
      })),
    });
    const blocks = (ids: string[]) => createTypedMock<UserBlocksService>({ getBlockedIdsByBlocker: async () => ids });
    const filtersOf = (meili: ReturnType<typeof meiliEcho>) =>
      (meili.multiSearch.mock.calls[0][0].queries as Q[]).map((q) => q.filter ?? '');

    it('blocked owners are excluded in search and autocomplete (escaped)', async () => {
      const searchMeili = meiliEcho();
      await new SearchService(searchMeili, prismaWhereVisible(), noKnownMake, nobodyLive, blocks(['bad"1'])).search({ q: 'x' }, 'viewer-1');
      expect(filtersOf(searchMeili).every((f) => f.includes('ownerId NOT IN ["bad\\"1"]'))).toBe(true);

      const autoMeili = meiliEcho();
      await new SearchService(autoMeili, prismaWhereVisible(), noKnownMake, nobodyLive, blocks(['bad'])).autocomplete('x', 8, 'viewer-1');
      expect(filtersOf(autoMeili).every((f) => f.includes('ownerId NOT IN ["bad"]'))).toBe(true);
    });

    it('fallback excludes blocked owners with notIn on the owner column', async () => {
      const prisma = prismaWith('services', FIXTURES.services);
      const meili = { index: () => ({ search: jest.fn().mockRejectedValue(new Error('down')) }) };
      await new SearchService(meili, createMockPrisma<PrismaService>(prisma), noKnownMake, createTypedMock<OperatorLiveService>(), blocks(['bad'])).search({ entityType: 'services' }, 'viewer-1');
      const delegate = prisma.carService as { findMany: jest.Mock };
      expect(delegate.findMany.mock.calls[0][0].where.userId).toEqual({ notIn: ['bad'] });
    });

    it('isOwn is true only on the viewer hits; anonymous gets isOwn: false', async () => {
      const meili = meiliEcho();
      const service = new SearchService(meili, prismaWhereVisible(), noKnownMake, nobodyLive, blocks([]));
      const mine = (await service.search({ q: 'x' }, 'viewer-1')) as { items: Record<string, unknown>[] };
      expect(mine.items.filter((i) => i.isOwn === true).every((i) => String(i.id).endsWith('-mine'))).toBe(true);
      expect(mine.items.some((i) => i.isOwn === false)).toBe(true);
      const anon = (await service.search({ q: 'x' })) as { items: Record<string, unknown>[] };
      expect(anon.items.every((i) => i.isOwn === false)).toBe(true);
    });

    it('an empty blocked list adds no filter (never an invalid "NOT IN []")', async () => {
      expect(buildBlockedOwnersFilter([])).toBeNull();
      const meili = meiliEcho();
      await new SearchService(meili, prismaWhereVisible(), noKnownMake, nobodyLive, blocks([])).search({ q: 'x' }, 'viewer-1');
      expect(filtersOf(meili).some((f) => f.includes('NOT IN'))).toBe(false);
    });
  });

  describe('(e) outbox UPSERT on card changes', () => {
    const upsert = (entityType: string, id: string) => searchSyncOutboxData(entityType as never, id);

    function uploadsPrisma() {
      const image = () => ({
        aggregate: jest.fn().mockResolvedValue({ _max: { order: 0 } }),
        count: jest.fn().mockResolvedValue(1),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue({ id: 'img-new' }),
        delete: jest.fn().mockResolvedValue({}),
        update: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn().mockResolvedValue({ id: 'img-2' }),
        findMany: jest.fn(),
        findUnique: jest.fn(),
      });
      const prisma: Record<string, unknown> = {
        outboxEvent: { create: jest.fn().mockResolvedValue({}) },
        listing: { findUnique: jest.fn().mockResolvedValue({ id: 'l1', sellerId: 'u1' }) },
        listingImage: image(),
        busListing: { findFirst: jest.fn().mockResolvedValue({ id: 'b1', userId: 'u1' }) },
        busListingImage: image(),
        $executeRaw: jest.fn().mockResolvedValue(1),
      };
      prisma.$transaction = jest.fn(async (arg: unknown) =>
        typeof arg === 'function' ? (arg as (tx: unknown) => unknown)(prisma) : Promise.all(arg as unknown[]),
      );
      return prisma as Record<string, jest.Mock & Record<string, jest.Mock>>;
    }
    const uploads = (prisma: Record<string, unknown>) =>
      new UploadImageManagerService(prisma as never, mockStoredFiles(), {
        del: jest.fn(), delPattern: jest.fn(),
      } as never);

    it('listing image add / delete / reorder', async () => {
      const prisma = uploadsPrisma();
      const svc = uploads(prisma);
      await svc.addImageToListing('l1', 'u1', '/uploads/a.jpg', false);
      prisma.listingImage.findUnique.mockResolvedValue({ id: 'img-1', listingId: 'l1', url: '/uploads/a.jpg', isPrimary: true, listing: { sellerId: 'u1', id: 'l1' } });
      await svc.removeImageFromListing('img-1', 'u1');
      prisma.listingImage.findMany.mockResolvedValue([{ id: 'i1', listingId: 'l1' }]);
      await svc.reorderImages('l1', 'u1', ['i1']);
      expect(prisma.outboxEvent.create).toHaveBeenCalledTimes(3);
      expect(prisma.outboxEvent.create).toHaveBeenNthCalledWith(1, upsert(ENTITY_TYPES.LISTING, 'l1'));
      expect(prisma.outboxEvent.create).toHaveBeenNthCalledWith(2, upsert(ENTITY_TYPES.LISTING, 'l1'));
      expect(prisma.outboxEvent.create).toHaveBeenNthCalledWith(3, upsert(ENTITY_TYPES.LISTING, 'l1'));
    });

    it('bus image add / delete (shared user-owned path)', async () => {
      const prisma = uploadsPrisma();
      const svc = uploads(prisma);
      await svc.addImageToBus('b1', 'u1', '/uploads/b.jpg', false);
      prisma.busListingImage.findUnique.mockResolvedValue({
        id: 'bi', busListingId: 'b1', url: '/uploads/b.jpg', isPrimary: false, busListing: { userId: 'u1', id: 'b1', deletedAt: null },
      });
      await svc.removeImageFromBus('bi', 'u1');
      expect(prisma.outboxEvent.create).toHaveBeenCalledTimes(2);
      expect(prisma.outboxEvent.create).toHaveBeenCalledWith(upsert(ENTITY_TYPES.BUS_LISTING, 'b1'));
    });

    it('service image replace writes an UPSERT inside the image transaction', async () => {
      const existingService = {
        id: 's1',
        userId: 'u1',
        status: 'DRAFT',
        version: 1,
        deletedAt: null,
        hiddenByOwnerStatus: false,
      };
      const tx = {
        carService: {
          findUnique: jest.fn().mockResolvedValue(existingService),
          update: jest.fn().mockResolvedValue({ ...existingService, version: 2 }),
        },
        carServiceImage: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn(), createMany: jest.fn() },
        outboxEvent: { create: jest.fn().mockResolvedValue({}) },
        $executeRaw: jest.fn().mockResolvedValue(1),
      };
      const prisma = {
        carService: { findUnique: jest.fn().mockResolvedValue(null) },
        $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
      };
      const svc = new ServicesService(
        createTypedMock<ConstructorParameters<typeof ServicesService>[0]>({}),
        createMockPrisma<PrismaService>(prisma),
        createTypedMock<ConstructorParameters<typeof ServicesService>[2]>({
          del: jest.fn(),
          delPattern: jest.fn(),
        }),
        createTypedMock<ConstructorParameters<typeof ServicesService>[3]>({ emit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof ServicesService>[4]>({}),
        createTypedMock<ConstructorParameters<typeof ServicesService>[5]>({}),
        mockStoredFiles(),
      );
      await svc.update('s1', 'u1', partialDto<UpdateServiceDto>({ images: ['/uploads/s.jpg'] }));
      expect(tx.outboxEvent.create).toHaveBeenCalledTimes(1);
      expect(tx.outboxEvent.create).toHaveBeenCalledWith(upsert(ENTITY_TYPES.CAR_SERVICE, 's1'));
    });

    it('premium expiry (cron) writes an UPSERT with each flag change', async () => {
      const txMock = jest.fn().mockResolvedValue([]);
      const prisma = {
        listing: { findMany: jest.fn().mockResolvedValue([{ id: 'l1', title: 't', sellerId: 'u1' }]), update: jest.fn() },
        busListing: { findMany: jest.fn().mockResolvedValue([]), update: jest.fn() },
        equipmentListing: { findMany: jest.fn().mockResolvedValue([{ id: 'e1', title: 't', userId: 'u1' }]), update: jest.fn() },
        outboxEvent: { create: jest.fn().mockReturnValue('outbox-op') },
        $transaction: txMock,
      };
      const cron = new PaymentsCronService(prisma as never, {} as never, {} as never, { create: jest.fn() } as never);
      await cron.expireFeaturedListings();
      expect(prisma.outboxEvent.create).toHaveBeenCalledWith(upsert(ENTITY_TYPES.LISTING, 'l1'));
      expect(prisma.outboxEvent.create).toHaveBeenCalledWith(upsert(ENTITY_TYPES.EQUIPMENT_LISTING, 'e1'));
      expect(txMock.mock.calls.every((c: unknown[][]) => (c[0] as unknown[]).includes('outbox-op'))).toBe(true);
    });

    it('featured activation writes an UPSERT with the flag change', async () => {
      const prisma = {
        listing: { update: jest.fn().mockReturnValue('update-op') },
        outboxEvent: { create: jest.fn().mockReturnValue('outbox-op') },
        $transaction: jest.fn().mockResolvedValue([]),
      };
      await new PaymentActivationService(prisma as never, {} as never).activateFeatured('LISTING', 'l1');
      expect(prisma.outboxEvent.create).toHaveBeenCalledWith(upsert(ENTITY_TYPES.LISTING, 'l1'));
      expect(prisma.$transaction).toHaveBeenCalledWith(['update-op', 'outbox-op']);
    });
  });

  describe('(f) /search DTO contract through the real validation pipe', () => {
    /** The allowed query params of GET /search (mobile copies this list). */
    const ALLOWED_PARAMS = {
      q: 'x', entityType: 'parts', view: 'sections', minPrice: '1', maxPrice: '9', category: 'ENGINE',
      governorateId: '3', wilayaId: '31', make: 'Toyota', condition: 'USED', dealType: 'SALE',
      sortBy: 'newest', page: '2', limit: '6',
    };
    const pipe = createAppValidationPipe();

    it('accepts every allowed param together', async () => {
      await expect(pipe.transform(ALLOWED_PARAMS, { type: 'query', metatype: SearchQueryDto })).resolves.toMatchObject({
        entityType: 'parts', view: 'sections', page: 2, limit: 6, governorateId: 3,
      });
    });

    it('rejects an unknown param (forbidNonWhitelisted)', async () => {
      await expect(
        pipe.transform({ ...ALLOWED_PARAMS, ownerId: 'x' }, { type: 'query', metatype: SearchQueryDto }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
