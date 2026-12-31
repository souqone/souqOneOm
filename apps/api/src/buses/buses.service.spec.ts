import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ListingStatus, Prisma } from '@prisma/client';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { BusesService } from './buses.service';
import { CreateBusListingDto } from './dto/create-bus-listing.dto';
import { UpdateBusListingDto } from './dto/update-bus-listing.dto';
import { QueryBusListingsDto } from './dto/query-bus-listings.dto';
import { partialDto } from '../../test/helpers/dto-builders';
import { invalidInput } from '../../test/helpers/invalid-input';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SearchService } from '../search/search.service';
import { GeoService } from '../locations/geo.service';
import { SellerContactGate } from '../common/services/seller-contact-gate.service';
import { ActiveListingsLimitService } from '../common/services/active-listings-limit.service';
import { UserBlocksService } from '../moderation/user-blocks.service';
import { StoredFilesService } from '../stored-files/stored-files.service';
import { mockStoredFiles } from '../../test/helpers/stored-files';

// ── Mocks ──

const mockPrisma = {
  busListing: {
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    count: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  },
  busListingImage: {
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    count: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  },
  busListingStatusLog: {
    create: jest.fn(),
    findMany: jest.fn(),
  },
  busListingPriceHistory: {
    create: jest.fn(),
  },
  outboxEvent: { create: jest.fn() },
  $executeRaw: jest.fn().mockResolvedValue(1),
  $transaction: jest.fn(),
  cleanupPolymorphicOrphans: jest.fn(),
};
mockPrisma.$transaction.mockImplementation(async (cb: unknown) => {
  if (typeof cb === 'function') return cb(mockPrisma);
  if (Array.isArray(cb)) return Promise.all(cb);
});

const mockRedis = {
  setNX: jest.fn(),
  get: jest.fn().mockResolvedValue(null),
  set: jest.fn().mockResolvedValue(undefined),
  del: jest.fn().mockResolvedValue(undefined),
  delPattern: jest.fn().mockResolvedValue(undefined),
};

const mockNotifications = {
  create: jest.fn().mockResolvedValue({}),
};

const mockSearch = {
  matchingIds: jest.fn().mockResolvedValue(['found-1']),
  indexDocument: jest.fn().mockResolvedValue(undefined),
  removeDocument: jest.fn().mockResolvedValue(undefined),
};

const mockGeoService = {
  validateLocationPair: jest.fn(),
};

const mockUserBlocks = {
  getBlockedIdsByBlocker: jest.fn().mockResolvedValue([]),
};

// ── Test Data ──

const mockBus = {
  id: 'bus-1',
  title: 'حافلة تويوتا كوستر',
  slug: 'test-bus-slug',
  description: 'حافلة ممتازة للنقل',
  dealType: 'SALE',
  hasContract: false,
  price: 10000,
  condition: 'USED',
  mileage: 1000,
  busType: 'COASTER',
  make: 'Toyota',
  model: 'Coaster',
  year: 2020,
  capacity: 30,
  status: 'ACTIVE',
  version: 1,
  viewCount: 5,
  userId: 'user-1',
  createdAt: new Date(),
  user: { id: 'user-1', username: 'seller', displayName: 'Seller', avatarUrl: null },
  images: [],
};

const mockImage = {
  id: 'img-1',
  url: '/uploads/bus1.jpg',
  order: 0,
  isPrimary: true,
  busListingId: 'bus-1',
  busListing: { userId: 'user-1' },
};

// ── Test Suite ──

describe('BusesService', () => {
  let service: BusesService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        { provide: StoredFilesService, useValue: mockStoredFiles() },
        BusesService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: RedisService, useValue: mockRedis },
        { provide: NotificationsService, useValue: mockNotifications },
        { provide: SearchService, useValue: mockSearch },
        { provide: GeoService, useValue: mockGeoService },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
        { provide: SellerContactGate, useValue: { assertCanPublish: jest.fn().mockResolvedValue(undefined) } },
        { provide: ActiveListingsLimitService, useValue: { assertWithinLimit: jest.fn().mockResolvedValue(undefined) } },
        { provide: UserBlocksService, useValue: mockUserBlocks },
      ],
    }).compile();
    service = module.get<BusesService>(BusesService);
  });

  // ════════════════════════════════════════════
  // Phase 1.1 — myListings() pagination
  // ════════════════════════════════════════════

  describe('myListings — pagination', () => {
    it('should return paginated results with meta', async () => {
      const items = [mockBus];
      mockPrisma.busListing.findMany.mockResolvedValue(items);
      mockPrisma.busListing.count.mockResolvedValue(25);

      const result = await service.myListings('user-1', 1, 20);

      expect(result.items).toHaveLength(1);
      expect(result.meta).toEqual({ total: 25, page: 1, limit: 20, totalPages: 2 });
    });

    it('should cap limit at 50', async () => {
      mockPrisma.busListing.findMany.mockResolvedValue([]);
      mockPrisma.busListing.count.mockResolvedValue(0);

      await service.myListings('user-1', 1, 200);

      expect(mockPrisma.busListing.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: 50 }),
      );
    });

    it('should use default page=1, limit=20', async () => {
      mockPrisma.busListing.findMany.mockResolvedValue([]);
      mockPrisma.busListing.count.mockResolvedValue(0);

      await service.myListings('user-1');

      expect(mockPrisma.busListing.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 0, take: 20 }),
      );
    });

    it('should calculate correct skip for page 3', async () => {
      mockPrisma.busListing.findMany.mockResolvedValue([]);
      mockPrisma.busListing.count.mockResolvedValue(0);

      await service.myListings('user-1', 3, 10);

      expect(mockPrisma.busListing.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 20, take: 10 }),
      );
    });
  });

  // ════════════════════════════════════════════
  // Phase 1.3 — viewCount rate-limit
  // ════════════════════════════════════════════

  describe('viewCount — rate limiting', () => {
    it('should increment viewCount on first visit (new IP)', async () => {
      mockPrisma.busListing.findFirst.mockResolvedValue(mockBus);
      mockRedis.setNX.mockResolvedValue(true); // key didn't exist → new visit

      await service.findOne('bus-1', '192.168.1.1');

      expect(mockRedis.setNX).toHaveBeenCalledWith('view:BUS_LISTING:bus-1:192.168.1.1', '1', 3600);
      expect(mockPrisma.busListing.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { viewCount: { increment: 1 } } }),
      );
    });

    it('should NOT increment viewCount on repeat visit (same IP within 1hr)', async () => {
      mockPrisma.busListing.findFirst.mockResolvedValue(mockBus);
      mockRedis.setNX.mockResolvedValue(false); // key already exists → repeat

      await service.findOne('bus-1', '192.168.1.1');

      expect(mockRedis.setNX).toHaveBeenCalled();
      expect(mockPrisma.busListing.update).not.toHaveBeenCalled();
    });

    it('should increment viewCount when no IP (graceful degradation)', async () => {
      mockPrisma.busListing.findFirst.mockResolvedValue(mockBus);

      await service.findOne('bus-1'); // no IP

      expect(mockRedis.setNX).not.toHaveBeenCalled();
      expect(mockPrisma.busListing.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { viewCount: { increment: 1 } } }),
      );
    });

    it('should rate-limit on findBySlug too', async () => {
      mockPrisma.busListing.findFirst.mockResolvedValue(mockBus);
      mockRedis.setNX.mockResolvedValue(false);

      await service.findBySlug('test-bus-slug', '10.0.0.1');

      expect(mockRedis.setNX).toHaveBeenCalledWith('view:BUS_LISTING:bus-1:10.0.0.1', '1', 3600);
      expect(mockPrisma.busListing.update).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException for non-existent listing', async () => {
      mockPrisma.busListing.findFirst.mockResolvedValue(null);

      await expect(service.findOne('non-existent')).rejects.toThrow(NotFoundException);
    });
  });

  // ════════════════════════════════════════════
  // Phase 2.1 — Status state machine
  // ════════════════════════════════════════════

  describe('update — status state machine', () => {
    type Transition = { from: string; to: string; dealType: string };
    const validTransitions: Transition[] = [
      { from: 'DRAFT', to: 'ACTIVE', dealType: 'SALE' },
      { from: 'ACTIVE', to: 'SOLD', dealType: 'SALE' },
      { from: 'ACTIVE', to: 'RENTED', dealType: 'RENTAL' },
      { from: 'ACTIVE', to: 'ARCHIVED', dealType: 'SALE' },
      { from: 'ARCHIVED', to: 'ACTIVE', dealType: 'SALE' },
      { from: 'RENTED', to: 'ACTIVE', dealType: 'RENTAL' },
    ];

    const invalidTransitions: Transition[] = [
      { from: 'SOLD', to: 'ACTIVE', dealType: 'SALE' },
      { from: 'SOLD', to: 'DRAFT', dealType: 'SALE' },
      { from: 'SUSPENDED', to: 'ACTIVE', dealType: 'SALE' },
      { from: 'ACTIVE', to: 'SUSPENDED', dealType: 'SALE' },
      { from: 'ACTIVE', to: 'SOLD', dealType: 'RENTAL' },
      { from: 'ACTIVE', to: 'RENTED', dealType: 'SALE' },
      { from: 'DRAFT', to: 'SOLD', dealType: 'SALE' },
      { from: 'DRAFT', to: 'RENTED', dealType: 'RENTAL' },
      { from: 'RENTED', to: 'SOLD', dealType: 'SALE' },
      { from: 'ARCHIVED', to: 'SOLD', dealType: 'SALE' },
    ];

    it.each(validTransitions)(
      'should allow $from → $to ($dealType)',
      async ({ from, to, dealType }) => {
        const rentalPrice = dealType === 'RENTAL' ? { dailyPrice: 40 } : {};
        mockPrisma.busListing.findUnique.mockResolvedValue({ ...mockBus, ...rentalPrice, status: from, dealType });
        mockPrisma.busListing.update.mockResolvedValue({ ...mockBus, status: to });

        await service.update('bus-1', 'user-1', partialDto<UpdateBusListingDto>({ version: 1, status: to as ListingStatus }));

        expect(mockPrisma.busListing.update).toHaveBeenCalled();
      },
    );

    it.each(invalidTransitions)(
      'should reject $from → $to ($dealType)',
      async ({ from, to, dealType }) => {
        mockPrisma.busListing.findUnique.mockResolvedValue({ ...mockBus, status: from, dealType });

        await expect(
          service.update('bus-1', 'user-1', partialDto<UpdateBusListingDto>({ version: 1, status: invalidInput<ListingStatus>(to, 'invalid transition status') })),
        ).rejects.toThrow(BadRequestException);
      },
    );

    it.each<{ change: Partial<UpdateBusListingDto>; held: Record<string, unknown> }>([
      {
        change: { dealType: 'RENTAL', hasContract: false, dailyPrice: 40 },
        held: { price: null, contractType: null, contractMonthly: null, contractExpiry: null },
      },
      {
        change: { dealType: 'SALE', price: 9000, dailyPrice: 40, withDriver: true },
        held: { dailyPrice: null, monthlyPrice: null, withDriver: false, contractClient: null },
      },
    ])('should keep nothing the $change.dealType bus does not have', async ({ change, held }) => {
      mockPrisma.busListing.findUnique.mockResolvedValue(mockBus);
      mockPrisma.busListing.update.mockResolvedValue(mockBus);

      await service.update('bus-1', 'user-1', partialDto<UpdateBusListingDto>({ version: 1, ...change }));

      expect(mockPrisma.busListing.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ data: expect.objectContaining(held) }),
      );
    });

    it('should allow update without status change', async () => {
      mockPrisma.busListing.findUnique.mockResolvedValue(mockBus);
      mockPrisma.busListing.update.mockResolvedValue({ ...mockBus, title: 'عنوان جديد' });

      await service.update('bus-1', 'user-1', { version: 1, title: 'عنوان جديد' });

      expect(mockPrisma.busListing.update).toHaveBeenCalled();
    });

    it('should reject update by non-owner', async () => {
      mockPrisma.busListing.findUnique.mockResolvedValue(mockBus);

      await expect(
        service.update('bus-1', 'other-user', { version: 1, title: 'hacked' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw NotFoundException for non-existent listing', async () => {
      mockPrisma.busListing.findUnique.mockResolvedValue(null);

      await expect(
        service.update('non-existent', 'user-1', { version: 1, title: 'test' }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // ════════════════════════════════════════════
  // Phase 2.2 — Batch image creation in $transaction
  // ════════════════════════════════════════════

  describe('addImages — $transaction', () => {
    it('should use $transaction for batch image creation', async () => {
      mockPrisma.busListing.findUnique.mockResolvedValue(mockBus);
      mockPrisma.busListingImage.count.mockResolvedValue(0);
      mockPrisma.$transaction.mockResolvedValueOnce([
        { id: 'img-1', url: '/a.jpg', order: 0, isPrimary: true },
        { id: 'img-2', url: '/b.jpg', order: 1, isPrimary: false },
      ]);

      const result = await service.addImages('bus-1', 'user-1', ['/a.jpg', '/b.jpg']);

      expect(mockPrisma.$transaction).toHaveBeenCalled();
      expect(result).toHaveLength(2);
    });

    it('should set first image as primary when no existing images', async () => {
      mockPrisma.busListing.findUnique.mockResolvedValue(mockBus);
      mockPrisma.busListingImage.count.mockResolvedValue(0);
      mockPrisma.$transaction.mockResolvedValueOnce([{ id: 'img-1' }]);

      await service.addImages('bus-1', 'user-1', ['/a.jpg']);

      // Verify the create calls passed to $transaction
      const txArg = mockPrisma.$transaction.mock.calls[0][0];
      expect(txArg).toHaveLength(1);
    });

    it('should reject addImages by non-owner', async () => {
      mockPrisma.busListing.findUnique.mockResolvedValue(mockBus);

      await expect(
        service.addImages('bus-1', 'other-user', ['/a.jpg']),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  // ════════════════════════════════════════════
  // Phase 2.3 — Image reindex on delete
  // ════════════════════════════════════════════

  describe('removeImage — reindex', () => {
    it('should reindex remaining images after deletion', async () => {
      mockPrisma.busListingImage.findUnique.mockResolvedValue(mockImage);
      mockPrisma.busListingImage.count.mockResolvedValue(3);
      mockPrisma.busListingImage.delete.mockResolvedValue(mockImage);
      mockPrisma.busListingImage.findMany.mockResolvedValue([
        { id: 'img-2', order: 2, busListingId: 'bus-1' },
        { id: 'img-3', order: 3, busListingId: 'bus-1' },
      ]);

      await service.removeImage('img-1', 'user-1');

      expect(mockPrisma.busListingImage.delete).toHaveBeenCalledWith({ where: { id: 'img-1' } });
      expect(mockPrisma.$transaction).toHaveBeenCalled();

      // Verify reindex: first remaining becomes order=0/isPrimary=true
      expect(mockPrisma.busListingImage.update).toHaveBeenNthCalledWith(1, {
        where: { id: 'img-2' },
        data: { order: 0, isPrimary: true },
      });
      expect(mockPrisma.busListingImage.update).toHaveBeenNthCalledWith(2, {
        where: { id: 'img-3' },
        data: { order: 1, isPrimary: false },
      });
    });

    it('should skip reindex when no remaining images', async () => {
      mockPrisma.busListingImage.findUnique.mockResolvedValue({
        ...mockImage,
        busListing: { ...mockImage.busListing, status: 'ARCHIVED' },
      });
      mockPrisma.busListingImage.count.mockResolvedValue(1);
      mockPrisma.busListingImage.delete.mockResolvedValue(mockImage);
      mockPrisma.busListingImage.findMany.mockResolvedValue([]);

      await service.removeImage('img-1', 'user-1');

      expect(mockPrisma.$transaction).toHaveBeenCalled();
      expect(mockPrisma.busListingImage.update).not.toHaveBeenCalled();
    });

    it('should reject removeImage by non-owner', async () => {
      mockPrisma.busListingImage.findUnique.mockResolvedValue(mockImage);

      await expect(
        service.removeImage('img-1', 'other-user'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw NotFoundException for non-existent image', async () => {
      mockPrisma.busListingImage.findUnique.mockResolvedValue(null);

      await expect(
        service.removeImage('non-existent', 'user-1'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // ════════════════════════════════════════════
  // Phase 4 — Observability
  // ════════════════════════════════════════════

  describe('soft delete', () => {
    it('should soft-delete instead of hard-delete', async () => {
      mockPrisma.busListing.findUnique.mockResolvedValue(mockBus);
      mockPrisma.busListing.update.mockResolvedValue({ ...mockBus, deletedAt: new Date() });

      const result = await service.remove('bus-1', 'user-1');

      expect(result.message).toBe('تم حذف الإعلان بنجاح');
      expect(mockPrisma.busListing.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { deletedAt: expect.any(Date) } }),
      );
    });
  });

  describe('status transition log', () => {
    it('should log status change on update', async () => {
      mockPrisma.busListing.findUnique.mockResolvedValue({ ...mockBus, status: 'ACTIVE' });
      mockPrisma.busListing.update.mockResolvedValue({ ...mockBus, status: 'SOLD' });
      mockPrisma.busListingStatusLog.create.mockResolvedValue({});

      await service.update('bus-1', 'user-1', partialDto<UpdateBusListingDto>({ version: 1, status: 'SOLD' }));

      expect(mockPrisma.busListingStatusLog.create).toHaveBeenCalledWith({
        data: {
          busListingId: 'bus-1',
          fromStatus: 'ACTIVE',
          toStatus: 'SOLD',
          changedBy: 'user-1',
        },
      });
    });

    it('should NOT log when status unchanged', async () => {
      mockPrisma.busListing.findUnique.mockResolvedValue(mockBus);
      mockPrisma.busListing.update.mockResolvedValue(mockBus);

      await service.update('bus-1', 'user-1', { version: 1, title: 'new title' });

      expect(mockPrisma.busListingStatusLog.create).not.toHaveBeenCalled();
    });
  });

  describe('getStatusHistory', () => {
    it('should return history for owner', async () => {
      mockPrisma.busListing.findUnique.mockResolvedValue(mockBus);
      mockPrisma.busListingStatusLog.findMany.mockResolvedValue([
        { fromStatus: 'DRAFT', toStatus: 'ACTIVE' },
      ]);

      const result = await service.getStatusHistory('bus-1', 'user-1');

      expect(result).toHaveLength(1);
    });

    it('should reject non-owner', async () => {
      mockPrisma.busListing.findUnique.mockResolvedValue(mockBus);

      await expect(
        service.getStatusHistory('bus-1', 'other-user'),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('getStats', () => {
    it('should return stats for owner', async () => {
      mockPrisma.busListing.findUnique.mockResolvedValue(mockBus);
      mockPrisma.busListingStatusLog.findMany.mockResolvedValue([]);

      const result = await service.getStats('bus-1', 'user-1');

      expect(result.viewCount).toBe(5);
      expect(result.statusHistory).toEqual([]);
    });

    it('should reject non-owner', async () => {
      mockPrisma.busListing.findUnique.mockResolvedValue(mockBus);

      await expect(
        service.getStats('bus-1', 'other-user'),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  // ════════════════════════════════════════════
  // Phase 5 — Scale
  // ════════════════════════════════════════════

  describe('Redis cache', () => {
    it('should return cached result for findAll', async () => {
      const cachedResult = { items: [mockBus], meta: { total: 1, page: 1, limit: 20, totalPages: 1 } };
      mockRedis.get.mockResolvedValue(cachedResult);

      const result = await service.findAll({});

      expect(result).toEqual(cachedResult);
      expect(mockPrisma.busListing.findMany).not.toHaveBeenCalled();
    });

    it('should cache findAll result on miss', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockPrisma.busListing.findMany.mockResolvedValue([mockBus]);
      mockPrisma.busListing.count.mockResolvedValue(1);

      await service.findAll({});

      expect(mockRedis.set).toHaveBeenCalledWith(
        expect.stringContaining('busListing:list:'),
        expect.objectContaining({ items: [mockBus] }),
        300,
      );
    });

    it('should return cached result for findOne', async () => {
      mockRedis.get.mockResolvedValue(mockBus);

      const result = await service.findOne('bus-1');

      expect(result).toEqual(mockBus);
      expect(mockPrisma.busListing.findFirst).not.toHaveBeenCalled();
    });

    it('should invalidate cache on create', async () => {
      mockPrisma.busListing.create.mockResolvedValue(mockBus);
      mockRedis.get.mockResolvedValue(null);

      await service.create(invalidInput<CreateBusListingDto>({
        title: 'حافلة جديدة',
        description: 'وصف',
        dealType: 'SALE',
        price: 10000,
        condition: 'USED',
        mileage: 1000,
        busType: 'COASTER',
        governorate: 'مسقط',
        images: ['https://example.com/bus.jpg'],
      }, 'legacy governorate field in test'), 'user-1');

      expect(mockRedis.delPattern).toHaveBeenCalledWith('busListing:list:*');
    });
  });

  describe('price audit trail', () => {
    it('should log price change on update', async () => {
      mockPrisma.busListing.findUnique.mockResolvedValue({ ...mockBus, price: { toString: () => '10000' } });
      mockPrisma.busListing.update.mockResolvedValue({ ...mockBus, price: { toString: () => '12000' } });
      mockPrisma.busListingPriceHistory.create.mockResolvedValue({});

      await service.update('bus-1', 'user-1', partialDto<UpdateBusListingDto>({ version: 1, price: 12000 }));

      expect(mockPrisma.busListingPriceHistory.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          busListingId: 'bus-1',
          changedBy: 'user-1',
        }),
      });
    });

    it('should NOT log when price unchanged', async () => {
      mockPrisma.busListing.findUnique.mockResolvedValue(mockBus);
      mockPrisma.busListing.update.mockResolvedValue(mockBus);

      await service.update('bus-1', 'user-1', { version: 1, title: 'new title' });

      expect(mockPrisma.busListingPriceHistory.create).not.toHaveBeenCalled();
    });
  });
  describe('cross-validation for locations (RED)', () => {
    it('should fail on create if wilaya mismatch', async () => {
      mockGeoService.validateLocationPair.mockRejectedValueOnce(new Error('Mismatch'));
      const dto = partialDto<CreateBusListingDto>({
        title: 'Bus',
        dealType: 'SALE',
        price: 10000,
        condition: 'USED',
        mileage: 1000,
        governorateId: 1,
        wilayaId: 10,
        images: ['https://example.com/bus.jpg'],
      });
      await expect(service.create(dto, 'user-1')).rejects.toThrow('Mismatch');
    });

    it('should fail on update if wilaya mismatch', async () => {
      mockPrisma.busListing.findUnique.mockResolvedValueOnce(mockBus);
      mockGeoService.validateLocationPair.mockRejectedValueOnce(new Error('Mismatch'));
      const dto = partialDto<UpdateBusListingDto>({ version: 1, governorateId: 1, wilayaId: 10 });
      await expect(service.update('bus-1', 'user-1', dto)).rejects.toThrow('Mismatch');
    });
  });

  describe('5-minute duplicate guard', () => {
    it('throws ConflictException when duplicate bus listing (with price=null) is created within 5 minutes', async () => {
      mockGeoService.validateLocationPair.mockResolvedValueOnce(undefined);
      mockPrisma.busListing.findFirst.mockResolvedValueOnce({ id: 'existing-bus' });
      const dto = partialDto<CreateBusListingDto>({
        title: 'حافلة للإيجار',
        description: 'حافلة 30 راكب مع سائق',
        dealType: 'RENTAL',
        dailyPrice: 80,
        condition: 'USED',
        mileage: 1000,
        busType: 'COASTER',
        make: 'Toyota',
        model: 'Coaster',
        year: 2022,
        capacity: 30,
        governorateId: 1,
        wilayaId: 101,
        images: ['https://example.com/bus.jpg'],
      });

      await expect(service.create(dto, 'user-1')).rejects.toThrow(
        new ConflictException('تم نشر إعلان مشابه جداً مؤخراً. يرجى الانتظار قليلاً.'),
      );
      expect(mockPrisma.busListing.findFirst).toHaveBeenCalledWith({
        where: expect.objectContaining({
          userId: 'user-1',
          title: 'حافلة للإيجار',
          description: 'حافلة 30 راكب مع سائق',
          dealType: 'RENTAL',
          price: null,
          deletedAt: null,
          createdAt: { gte: expect.any(Date) },
        }),
      });
      expect(mockPrisma.busListing.create).not.toHaveBeenCalled();
    });

    it('allows creation when no duplicate exists and matches Decimal price when provided', async () => {
      mockGeoService.validateLocationPair.mockResolvedValueOnce(undefined);
      mockPrisma.busListing.findFirst.mockResolvedValueOnce(null);
      mockPrisma.busListing.create.mockResolvedValueOnce(mockBus);
      const dto = partialDto<CreateBusListingDto>({
        title: 'حافلة للبيع',
        description: 'حافلة نظيفة جداً',
        dealType: 'SALE',
        condition: 'USED',
        mileage: 1000,
        busType: 'COASTER',
        make: 'Toyota',
        model: 'Coaster',
        year: 2022,
        capacity: 30,
        price: 8500,
        governorateId: 1,
        wilayaId: 101,
        images: ['https://example.com/bus.jpg'],
      });

      await expect(service.create(dto, 'user-1')).resolves.toBeDefined();
      expect(mockPrisma.busListing.findFirst).toHaveBeenCalledWith({
        where: expect.objectContaining({
          price: new Prisma.Decimal(8500),
          deletedAt: null,
        }),
      });
      expect(mockPrisma.busListing.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('D-460 Fix 2: findAll preserves block filter alongside search and price filters', () => {
    it('preserves userId notIn blockedIds inside where.AND when search text is present', async () => {
      mockUserBlocks.getBlockedIdsByBlocker.mockResolvedValueOnce(['blocked-user-1']);
      mockPrisma.busListing.findMany.mockResolvedValueOnce([]);
      mockPrisma.busListing.count.mockResolvedValueOnce(0);

      await service.findAll(partialDto<QueryBusListingsDto>({ search: 'Coaster' }), 'viewer-1');

      const findManyCall = mockPrisma.busListing.findMany.mock.calls[0][0];
      expect(findManyCall.where.AND).toEqual(
        expect.arrayContaining([
          { userId: { notIn: ['blocked-user-1'] } },
          { id: { in: ['found-1'] } },
        ]),
      );
    });

    it('preserves userId notIn blockedIds inside where.AND when price range is present', async () => {
      mockUserBlocks.getBlockedIdsByBlocker.mockResolvedValueOnce(['blocked-user-2']);
      mockPrisma.busListing.findMany.mockResolvedValueOnce([]);
      mockPrisma.busListing.count.mockResolvedValueOnce(0);

      await service.findAll(partialDto<QueryBusListingsDto>({ minPrice: 1000, maxPrice: 5000 }), 'viewer-1');

      const findManyCall = mockPrisma.busListing.findMany.mock.calls[0][0];
      expect(findManyCall.where.AND).toEqual(
        expect.arrayContaining([
          { userId: { notIn: ['blocked-user-2'] } },
          { price: { gte: new Prisma.Decimal(1000), lte: new Prisma.Decimal(5000) } },
        ]),
      );
    });
  });
});
