import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException, ForbiddenException, BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ServicesService } from './services.service';
import { UpdateServiceDto } from './dto/update-service.dto';
import { SERVICE_PRICE_RANGE_MESSAGE } from '../common/form-rules/service.rules';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaService } from '../prisma/prisma.service';
import { GeoService } from '../locations/geo.service';
import { RedisService } from '../redis/redis.service';
import { SearchService } from '../search/search.service';
import { SellerContactGate } from '../common/services/seller-contact-gate.service';
import { ActiveListingsLimitService } from '../common/services/active-listings-limit.service';
import { UserBlocksService } from '../moderation/user-blocks.service';
import { partialDto } from '../../test/helpers/dto-builders';
import { invalidInput } from '../../test/helpers/invalid-input';
import { StoredFilesService } from '../stored-files/stored-files.service';
import { mockStoredFiles } from '../../test/helpers/stored-files';

// ── Mocks ──────────────────────────────────────────
const mockPrisma = {
  carService: {
    create: jest.fn(),
    findMany: jest.fn(),
    findFirst: jest.fn().mockResolvedValue(null),
    findUnique: jest.fn(),
    count: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    fields: { workingHoursClose: 'workingHoursClose' },
  },
  carServiceImage: {
    count: jest.fn().mockResolvedValue(1),
  },
  outboxEvent: {
    create: jest.fn(),
  },
  cleanupPolymorphicOrphans: jest.fn(),
  $executeRaw: jest.fn().mockResolvedValue(1),
  $transaction: jest.fn().mockImplementation(async (callback) => {
    return await callback(mockPrisma);
  }),
};

const mockRedis = {
  get: jest.fn().mockResolvedValue(null),
  set: jest.fn().mockResolvedValue(undefined),
  setNX: jest.fn().mockResolvedValue(true),
  del: jest.fn().mockResolvedValue(undefined),
  delPattern: jest.fn().mockResolvedValue(undefined),

  isReady: jest.fn().mockReturnValue(true),
};

const mockSearch = {
  matchingIds: jest.fn().mockResolvedValue(['found-1']),
  indexDocument: jest.fn().mockResolvedValue(undefined),
  removeDocument: jest.fn().mockResolvedValue(undefined),
};

const mockEventEmitter = {
  emit: jest.fn(),
};

const mockGeoService = {
  validateLocationPair: jest.fn(),
};

// ── Test data ──────────────────────────────────────
const mockItem = {
  id: 'svc-1',
  title: 'خدمة تغيير زيت',
  slug: 'test-slug',
  description: 'وصف الخدمة',
  serviceType: 'MAINTENANCE',
  providerType: 'WORKSHOP',
  providerName: 'ورشة الأمان',
  priceFrom: { toNumber: () => 5 },
  currency: 'OMR',
  governorateId: 1,
  wilayaId: 101,
  governorateRef: { id: 1, nameAr: 'مسقط', nameEn: 'Muscat' },
  wilayaRef: { id: 101, nameAr: 'بوشر', nameEn: 'Bawshar' },
  status: 'ACTIVE',
  userId: 'user-1',
  viewCount: 0,
  createdAt: new Date(),
  images: [{ url: 'https://img.test/1.jpg' }],
  user: { id: 'user-1', username: 'test', displayName: 'Test', avatarUrl: null },
};

const mockLimitService = {
  assertWithinLimit: jest.fn().mockResolvedValue(undefined),
};

const mockUserBlocks = {
  getBlockedIdsByBlocker: jest.fn().mockResolvedValue([]),
};

describe('ServicesService', () => {
  let service: ServicesService;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        { provide: StoredFilesService, useValue: mockStoredFiles() },
        ServicesService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: RedisService, useValue: mockRedis },
        { provide: SearchService, useValue: mockSearch },
        { provide: GeoService, useValue: mockGeoService },
        { provide: EventEmitter2, useValue: mockEventEmitter },
        { provide: SellerContactGate, useValue: { assertCanPublish: jest.fn().mockResolvedValue(undefined) } },
        { provide: ActiveListingsLimitService, useValue: mockLimitService },
        { provide: UserBlocksService, useValue: mockUserBlocks },
      ],
    }).compile();

    service = module.get<ServicesService>(ServicesService);
  });

  // ══════════════════════════════════════
  // CREATE
  // ══════════════════════════════════════
  describe('create', () => {
    it('should create a service and sync to Meilisearch', async () => {
      mockPrisma.carService.create.mockResolvedValue(mockItem);

      const dto = partialDto<Parameters<ServicesService['create']>[0]>({
        title: 'خدمة تغيير زيت',
        description: 'وصف الخدمة بالتفصيل',
        serviceType: 'MAINTENANCE',
        providerType: 'WORKSHOP',
        providerName: 'ورشة الأمان',
        governorateId: 1,
        wilayaId: 101,
      });

      const result = await service.create(dto, 'user-1');

      expect(result).toEqual(mockItem);
      expect(mockPrisma.carService.create).toHaveBeenCalledTimes(1);
      expect(mockLimitService.assertWithinLimit).toHaveBeenCalledWith('user-1', expect.anything(), 'services');
      expect(mockRedis.delPattern).toHaveBeenCalled();
    });

    it('should fail on create if wilaya mismatch (RED)', async () => {
      mockGeoService.validateLocationPair.mockRejectedValueOnce(new BadRequestException('Invalid location pair'));
      await expect(
        service.create(partialDto<Parameters<ServicesService['create']>[0]>({ governorateId: 1, wilayaId: 999 }), 'user-1'),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ══════════════════════════════════════
  // FIND ALL (cached)
  // ══════════════════════════════════════
  describe('findAll', () => {
    it('should return paginated results', async () => {
      mockPrisma.carService.findMany.mockResolvedValue([mockItem]);
      mockPrisma.carService.count.mockResolvedValue(1);
      mockRedis.get.mockResolvedValue(null);

      const result = await service.findAll({ page: 1, limit: 20 });

      expect(result.items).toHaveLength(1);
      expect(result.meta.total).toBe(1);
      expect(result.meta.page).toBe(1);
      expect(mockRedis.set).toHaveBeenCalled();
    });

    it('should return cached result if available', async () => {
      const cached = { items: [mockItem], meta: { total: 1 } };
      mockRedis.get.mockResolvedValue(cached);

      const result = await service.findAll({});
      expect(result).toEqual(cached);
      expect(mockPrisma.carService.findMany).not.toHaveBeenCalled();
    });

    it('should apply filters correctly', async () => {
      mockPrisma.carService.findMany.mockResolvedValue([]);
      mockPrisma.carService.count.mockResolvedValue(0);
      mockRedis.get.mockResolvedValue(null);

      await service.findAll(partialDto<Parameters<ServicesService['findAll']>[0]>({
        search: 'زيت',
        serviceType: invalidInput('MAINTENANCE', 'raw serviceType string'),
        governorateId: 1,
        page: 1,
        limit: 20,
      }));

      const callArgs = mockPrisma.carService.findMany.mock.calls[0][0];
      expect(callArgs.where.AND).toEqual([{ id: { in: ['found-1'] } }]);
      expect(callArgs.where.serviceType).toBe('MAINTENANCE');
      expect(callArgs.where.governorateId).toBe(1);
    });
  });

  // ══════════════════════════════════════
  // FIND ONE (viewCount rate-limited)
  // ══════════════════════════════════════
  describe('findOne', () => {
    it('should increment viewCount on first view from an IP', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue(mockItem);
      mockRedis.get.mockResolvedValue(null); // no cache, no view lock

      const result = await service.findOne('svc-1', '192.168.1.1');

      expect(result).toEqual(mockItem);
      expect(mockPrisma.carService.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { viewCount: { increment: 1 } } }),
      );
    });

    it('should NOT increment viewCount for duplicate IP within cooldown', async () => {
      mockRedis.get.mockResolvedValueOnce(null); // detail cache miss
      mockPrisma.carService.findUnique.mockResolvedValue(mockItem);
      mockRedis.setNX.mockResolvedValueOnce(false); // IP already viewed

      await service.findOne('svc-1', '192.168.1.1');

      expect(mockPrisma.carService.update).not.toHaveBeenCalled();
    });

    it("does not count the owner's own visit", async () => {
      mockRedis.get.mockResolvedValue(null);
      mockPrisma.carService.findUnique.mockResolvedValue(mockItem);

      await service.findOne('svc-1', '192.168.1.1', mockItem.userId);

      expect(mockPrisma.carService.update).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException for non-existent ID', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockPrisma.carService.findUnique.mockResolvedValue(null);

      await expect(service.findOne('nonexistent')).rejects.toThrow(NotFoundException);
    });
  });

  // ══════════════════════════════════════
  // MY LISTINGS (paginated)
  // ══════════════════════════════════════
  describe('myListings', () => {
    it('should return paginated user listings', async () => {
      mockPrisma.carService.findMany.mockResolvedValue([mockItem]);
      mockPrisma.carService.count.mockResolvedValue(1);

      const result = await service.myListings('user-1', 1, 20);

      expect(result.items).toHaveLength(1);
      expect(result.meta).toEqual({ total: 1, page: 1, limit: 20, totalPages: 1 });
      expect(mockPrisma.carService.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { userId: 'user-1', deletedAt: null }, skip: 0, take: 20 }),
      );
    });
  });

  // ══════════════════════════════════════
  // UPDATE (safe field mapping)
  // ══════════════════════════════════════
  describe('update', () => {
    it('should update and sync to Meilisearch', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue(mockItem);
      mockPrisma.carService.update.mockResolvedValue({ ...mockItem, title: 'خدمة جديدة' });

      const result = await service.update('svc-1', 'user-1', { title: 'خدمة جديدة' });

      expect(result.title).toBe('خدمة جديدة');
      expect(mockRedis.del).toHaveBeenCalled();
    });

    it('should throw ForbiddenException if not owner', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue(mockItem);

      await expect(
        service.update('svc-1', 'other-user', { title: 'hack' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should convert decimal fields correctly', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue(mockItem);
      mockPrisma.carService.update.mockResolvedValue(mockItem);

      await service.update('svc-1', 'user-1', { priceFrom: 10 });

      const updateCall = mockPrisma.carService.update.mock.calls[0][0];
      const { Decimal } = require('@prisma/client/runtime/library');
      expect(updateCall.data.priceFrom).toBeInstanceOf(Decimal);
    });
    it('should fail on update if wilaya mismatch (RED)', async () => {
      mockPrisma.carService.findUnique.mockResolvedValueOnce(mockItem);
      mockGeoService.validateLocationPair.mockRejectedValueOnce(new Error('Mismatch'));
      const dto = partialDto<Parameters<ServicesService['update']>[2]>({ governorateId: 1, wilayaId: 10 });
      await expect(service.update('svc-1', 'user-1', dto)).rejects.toThrow('Mismatch');
    });

    it('should not invoke assertWithinLimit when updating already-active listing without becoming active', async () => {
      mockPrisma.carService.findUnique.mockResolvedValueOnce({ ...mockItem, status: 'ACTIVE', hiddenByOwnerStatus: false });
      mockPrisma.carService.update.mockResolvedValueOnce({ ...mockItem, title: 'عنوان محدث' });

      await service.update('svc-1', 'user-1', { title: 'عنوان محدث', status: 'ACTIVE' } as UpdateServiceDto);
      expect(mockLimitService.assertWithinLimit).not.toHaveBeenCalled();
    });

    it('should invoke assertWithinLimit with services vertical when updating an INACTIVE listing to ACTIVE', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue({ ...mockItem, status: 'INACTIVE', hiddenByOwnerStatus: false });
      mockPrisma.carService.update.mockResolvedValueOnce({ ...mockItem, status: 'ACTIVE' });

      await service.update('svc-1', 'user-1', { status: 'ACTIVE' } as UpdateServiceDto);
      expect(mockLimitService.assertWithinLimit).toHaveBeenCalledWith('user-1', expect.anything(), 'services');
    });
  });

  // ══════════════════════════════════════
  // REMOVE
  // ══════════════════════════════════════
  describe('update keeps the top price at or above the lowest price', () => {
    const { Decimal } = require('@prisma/client/runtime/library');
    const stored = (priceFrom: number | null, priceTo: number | null) => ({
      ...mockItem,
      priceFrom: priceFrom == null ? null : new Decimal(priceFrom),
      priceTo: priceTo == null ? null : new Decimal(priceTo),
    });

    it('rejects a top price below the stored lowest price when only priceTo is sent', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue(stored(20, null));
      const error = await service.update('svc-1', 'user-1', { priceTo: 10 }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        message: SERVICE_PRICE_RANGE_MESSAGE,
        fieldErrors: [{ field: 'priceTo', code: 'OUT_OF_RANGE' }],
      });
      expect(mockPrisma.carService.update).not.toHaveBeenCalled();
    });

    it('rejects a lowest price above the stored top price when only priceFrom is sent', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue(stored(5, 30));
      await expect(service.update('svc-1', 'user-1', { priceFrom: 40 })).rejects.toThrow(BadRequestException);
      expect(mockPrisma.carService.update).not.toHaveBeenCalled();
    });

    it('accepts an equal top price and a top price above the stored lowest price', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue(stored(20, null));
      mockPrisma.carService.update.mockResolvedValue(mockItem);
      await expect(service.update('svc-1', 'user-1', { priceTo: 20 })).resolves.toBeDefined();
      await expect(service.update('svc-1', 'user-1', { priceTo: 25 })).resolves.toBeDefined();
    });

    it('clearing the top price with null saves it as empty, so a higher lowest price is accepted', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue(stored(5, 30));
      mockPrisma.carService.update.mockResolvedValue(mockItem);
      await service.update('svc-1', 'user-1', partialDto<UpdateServiceDto>({ priceFrom: 40, priceTo: null }));
      const data = mockPrisma.carService.update.mock.calls[0][0].data;
      expect(data.priceTo).toBeNull();
      expect(data.priceFrom).toBeInstanceOf(Decimal);
    });

    it('a stranger still gets 403, not the price error', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue(stored(20, null));
      await expect(service.update('svc-1', 'other-user', { priceTo: 10 })).rejects.toThrow(ForbiddenException);
    });
  });

  describe('remove', () => {
    it('should delete and cleanup orphans + Meilisearch', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue(mockItem);
      mockPrisma.carService.delete.mockResolvedValue(mockItem);

      const result = await service.remove('svc-1', 'user-1');

      expect(result.message).toBe('تم حذف الإعلان بنجاح');
      expect(mockPrisma.cleanupPolymorphicOrphans).toHaveBeenCalledWith('CAR_SERVICE', 'svc-1');
      expect(mockRedis.del).toHaveBeenCalled();
    });

    it('should throw ForbiddenException if not owner', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue(mockItem);

      await expect(service.remove('svc-1', 'other-user')).rejects.toThrow(ForbiddenException);
    });
  });

  // ══════════════════════════════════════
  // ARCHIVE / RESTORE
  // ══════════════════════════════════════
  describe('archive and restore', () => {
    const archivedItem = { ...mockItem, status: 'ARCHIVED' };

    it('archives an ACTIVE service and bumps the version it was sent', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue(mockItem);
      mockPrisma.carService.update.mockResolvedValue(archivedItem);

      const result = await service.archive('svc-1', 'user-1', 4);

      expect(result).toBe(archivedItem);
      expect(mockPrisma.carService.update).toHaveBeenCalledWith({
        where: { id: 'svc-1', version: 4, status: 'ACTIVE', deletedAt: null },
        data: { status: 'ARCHIVED', version: { increment: 1 } },
      });
    });

    it('restores an ARCHIVED service within the services publish limit', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue(archivedItem);
      mockPrisma.carService.update.mockResolvedValue(mockItem);

      const result = await service.restore('svc-1', 'user-1', 4);

      expect(result.status).toBe('ACTIVE');
      expect(mockLimitService.assertWithinLimit).toHaveBeenCalledWith('user-1', mockPrisma, 'services');
    });

    it('answers 409 when the versioned write matches no row', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue(mockItem);
      mockPrisma.carService.update.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('no row', { code: 'P2025', clientVersion: 'test' }),
      );

      await expect(service.archive('svc-1', 'user-1', 1)).rejects.toThrow(ConflictException);
    });

    it.each<[string, 'archive' | 'restore', string]>([
      ['archiving an ARCHIVED service', 'archive', 'ARCHIVED'],
      ['restoring an ACTIVE service', 'restore', 'ACTIVE'],
      ['restoring a SUSPENDED service', 'restore', 'SUSPENDED'],
    ])('refuses %s without writing', async (_case, command, status) => {
      mockPrisma.carService.findUnique.mockResolvedValue({ ...mockItem, status });
      mockPrisma.carService.update.mockClear();

      await expect(service[command]('svc-1', 'user-1', 1)).rejects.toMatchObject({
        response: { code: 'INVALID_STATUS_TRANSITION' },
      });
      expect(mockPrisma.carService.update).not.toHaveBeenCalled();
    });

    it('should throw ForbiddenException if not owner', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue(mockItem);

      await expect(service.archive('svc-1', 'other-user', 1)).rejects.toThrow(ForbiddenException);
    });
  });

  // ══════════════════════════════════════
  // EVENT EMISSION
  // ══════════════════════════════════════
  describe('event emission', () => {
    it('should emit listing.created on create', async () => {
      mockPrisma.carService.create.mockResolvedValue(mockItem);
      await service.create(partialDto<Parameters<ServicesService['create']>[0]>({ title: 'خدمة', description: 'وصف بالتفصيل', serviceType: 'MAINTENANCE', providerType: 'WORKSHOP', providerName: 'ورشة', governorateId: 1, wilayaId: 101, priceFrom: 10, images: ['https://img.test/1.jpg'] }), 'user-1');
      expect(mockEventEmitter.emit).toHaveBeenCalledWith('listing.created', expect.objectContaining({ entityType: 'CAR_SERVICE', userId: 'user-1' }));
    });

    it('should emit listing.updated on update', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue(mockItem);
      mockPrisma.carService.update.mockResolvedValue(mockItem);
      await service.update('svc-1', 'user-1', { title: 'جديد' });
      expect(mockEventEmitter.emit).toHaveBeenCalledWith('listing.updated', expect.objectContaining({ listingId: 'svc-1' }));
    });

    it('should emit listing.deleted on remove', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue(mockItem);
      mockPrisma.carService.delete.mockResolvedValue(mockItem);
      await service.remove('svc-1', 'user-1');
      expect(mockEventEmitter.emit).toHaveBeenCalledWith('listing.deleted', expect.objectContaining({ listingId: 'svc-1' }));
    });

    it('should emit listing.status_changed on archive', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue(mockItem);
      mockPrisma.carService.update.mockResolvedValue({ ...mockItem, status: 'ARCHIVED' });
      await service.archive('svc-1', 'user-1', 1);
      expect(mockEventEmitter.emit).toHaveBeenCalledWith('listing.status_changed', expect.objectContaining({ status: 'ARCHIVED' }));
    });
  });

  describe('5-minute duplicate guard', () => {
    it('throws ConflictException when duplicate car service is created within 5 minutes', async () => {
      mockGeoService.validateLocationPair.mockResolvedValueOnce(undefined);
      mockPrisma.carService.findFirst.mockResolvedValueOnce({ id: 'existing-svc' });
      const dto = partialDto<Parameters<ServicesService['create']>[0]>({
        title: 'خدمة تغيير زيت',
        description: 'تغيير زيت مع فلتر أصلي',
        serviceType: 'MAINTENANCE',
        providerType: 'WORKSHOP',
        providerName: 'ورشة الأمان',
        priceFrom: 12,
        governorateId: 1,
        wilayaId: 101,
      });

      await expect(service.create(dto, 'user-1')).rejects.toThrow(
        new ConflictException('تم نشر إعلان مشابه جداً مؤخراً. يرجى الانتظار قليلاً.'),
      );
      expect(mockPrisma.carService.findFirst).toHaveBeenCalledWith({
        where: expect.objectContaining({
          userId: 'user-1',
          title: 'خدمة تغيير زيت',
          description: 'تغيير زيت مع فلتر أصلي',
          serviceType: 'MAINTENANCE',
          priceFrom: new Prisma.Decimal(12),
          deletedAt: null,
          createdAt: { gte: expect.any(Date) },
        }),
      });
      expect(mockPrisma.carService.create).not.toHaveBeenCalled();
    });

    it('allows creation when no duplicate exists and uses priceFrom: null when omitted', async () => {
      mockGeoService.validateLocationPair.mockResolvedValueOnce(undefined);
      mockPrisma.carService.findFirst.mockResolvedValueOnce(null);
      mockPrisma.carService.create.mockResolvedValueOnce(mockItem);
      const dto = partialDto<Parameters<ServicesService['create']>[0]>({
        title: 'خدمة فحص شامل',
        description: 'فحص كمبيوتر وميكانيك',
        serviceType: 'INSPECTION',
        providerType: 'WORKSHOP',
        providerName: 'ورشة الأمان',
        governorateId: 1,
        wilayaId: 101,
      });

      await expect(service.create(dto, 'user-1')).resolves.toBeDefined();
      expect(mockPrisma.carService.findFirst).toHaveBeenCalledWith({
        where: expect.objectContaining({
          priceFrom: null,
          deletedAt: null,
        }),
      });
      expect(mockPrisma.carService.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('D-460 Fix 1: findAll geo search visibility, bounding box, cap, and block cache bypass', () => {
    it('applies visibility predicates, block filter, bounding-box prefilter, 500-row cap, and skips shared cache when viewer has blocks', async () => {
      mockUserBlocks.getBlockedIdsByBlocker.mockResolvedValueOnce(['blocked-owner']);
      mockPrisma.carService.findMany.mockResolvedValueOnce([
        {
          ...mockItem,
          id: 'svc-near',
          userId: 'ok-owner',
          latitude: 23.588,
          longitude: 58.382,
        },
      ]);

      const result = await service.findAll(
        partialDto<Parameters<ServicesService['findAll']>[0]>({ latitude: 23.588, longitude: 58.382, radiusKm: 10 }),
        'viewer-1',
      );

      expect(result.items).toHaveLength(1);
      expect(mockRedis.get).not.toHaveBeenCalled();
      expect(mockRedis.set).not.toHaveBeenCalled();

      expect(mockPrisma.carService.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          take: 500,
          orderBy: { id: 'asc' },
          where: expect.objectContaining({
            status: 'ACTIVE',
            deletedAt: null,
            hiddenByOwnerStatus: false,
            hiddenByModeration: false,
            AND: expect.arrayContaining([{ userId: { notIn: ['blocked-owner'] } }]),
            latitude: expect.objectContaining({
              gte: expect.any(Number),
              lte: expect.any(Number),
            }),
            longitude: expect.objectContaining({
              gte: expect.any(Number),
              lte: expect.any(Number),
            }),
          }),
        }),
      );
    });

    it('reads/writes shared cache on geo query when viewer has no blocks', async () => {
      mockUserBlocks.getBlockedIdsByBlocker.mockResolvedValueOnce([]);
      mockPrisma.carService.findMany.mockResolvedValueOnce([
        {
          ...mockItem,
          id: 'svc-near',
          latitude: 23.588,
          longitude: 58.382,
        },
      ]);

      await service.findAll(
        partialDto<Parameters<ServicesService['findAll']>[0]>({ latitude: 23.588, longitude: 58.382, radiusKm: 10 }),
        'viewer-1',
      );

      expect(mockRedis.get).toHaveBeenCalledTimes(1);
      expect(mockRedis.set).toHaveBeenCalledTimes(1);
    });
  });

  describe('findAll answers that would be wrong from the cache', () => {
    const NEAR_ME = { latitude: 23.588, longitude: 58.382 };

    beforeEach(() => {
      mockPrisma.carService.findMany.mockResolvedValueOnce([]);
      mockPrisma.carService.count.mockResolvedValueOnce(0);
    });

    it.each([
      ['who is open now', { isOpenNow: true }],
      ['who is open now near me', { isOpenNow: true, ...NEAR_ME }],
      ['a text', { search: 'ميكانيكي' }],
      ['a text near me', { search: 'ميكانيكي', ...NEAR_ME }],
    ])('are read fresh: %s', async (_question, query) => {
      await service.findAll(partialDto<Parameters<ServicesService['findAll']>[0]>(query));

      expect(mockRedis.get).not.toHaveBeenCalled();
      expect(mockRedis.set).not.toHaveBeenCalled();
    });
  });
});
