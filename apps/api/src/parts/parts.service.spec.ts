import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Test, TestingModule } from '@nestjs/testing';
import { PartsService } from './parts.service';
import { PartMakesNormalizer } from './part-makes.normalizer';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { GeoService } from '../locations/geo.service';
import { SearchService } from '../search/search.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { SellerContactGate } from '../common/services/seller-contact-gate.service';
import { ActiveListingsLimitService } from '../common/services/active-listings-limit.service';
import { partialDto } from '../../test/helpers/dto-builders';
import { StoredFilesService } from '../stored-files/stored-files.service';
import { mockStoredFiles } from '../../test/helpers/stored-files';

describe('PartsService', () => {
  let service: PartsService;
  
  const mockGeoService = {
    validateLocationPair: jest.fn(),
  };

  const mockPrisma: any = {
    brand: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'cbrand_toyota_01', name: 'Toyota', nameAr: 'تويوتا', slug: 'toyota' },
        { id: 'cbrand_nissan_02', name: 'Nissan', nameAr: 'نيسان', slug: 'nissan' },
      ]),
    },
    sparePart: {
      create: jest.fn(),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    outboxEvent: { create: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn(async (cb: any) => cb(mockPrisma)),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    
    mockPrisma.sparePart.create.mockResolvedValue({ id: '1', price: { toNumber: () => 10 } });
    mockPrisma.sparePart.findUnique.mockResolvedValue({ id: '1', sellerId: 'seller-1' });
    mockPrisma.sparePart.update.mockResolvedValue({ id: '1', price: { toNumber: () => 10 } });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        { provide: StoredFilesService, useValue: mockStoredFiles() },
        PartsService,
        PartMakesNormalizer,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: RedisService, useValue: { get: jest.fn(), set: jest.fn(), setNX: jest.fn(), del: jest.fn(), delPattern: jest.fn() } },
        { provide: GeoService, useValue: mockGeoService },
        { provide: SearchService, useValue: { indexDocument: jest.fn(), removeDocument: jest.fn() } },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
        { provide: SellerContactGate, useValue: { assertCanPublish: jest.fn().mockResolvedValue(undefined) } },
        { provide: ActiveListingsLimitService, useValue: { assertWithinLimit: jest.fn().mockResolvedValue(undefined) } },
      ],
    }).compile();

    service = module.get<PartsService>(PartsService);
  });

  describe('cross-validation for locations', () => {
    it('should fail on create if wilaya mismatch', async () => {
      mockGeoService.validateLocationPair.mockRejectedValueOnce(new Error('Mismatch'));
      const dto = partialDto<Parameters<PartsService['create']>[0]>({ title: 'Part', dealType: 'SALE', condition: 'NEW', isOriginal: true, price: 100, governorateId: 1, wilayaId: 10, images: ['https://example.com/p.jpg'] });
      await expect(service.create(dto, 'seller-1')).rejects.toThrow('Mismatch');
    });

    it('should fail on update if wilaya mismatch', async () => {
      mockGeoService.validateLocationPair.mockRejectedValueOnce(new Error('Mismatch'));
      const dto = partialDto<Parameters<PartsService['create']>[0]>({ governorateId: 1, wilayaId: 10 });
      await expect(service.update('1', 'seller-1', dto)).rejects.toThrow('Mismatch');
    });
  });

  describe('views', () => {
    it("counts a visitor's view and not the owner's own", async () => {
      mockPrisma.sparePart.findUnique.mockResolvedValue({ id: '1', sellerId: 'seller-1', status: 'ACTIVE' });

      await service.findOne('1', 'seller-1');
      expect(mockPrisma.sparePart.update).not.toHaveBeenCalled();

      await service.findOne('1', 'buyer-1');
      expect(mockPrisma.sparePart.update).toHaveBeenCalledTimes(1);
    });
  });

  describe('warranty length', () => {
    const owned = { id: '1', sellerId: 'seller-1', dealType: 'SALE', status: 'ACTIVE', hasWarranty: true, warrantyDuration: null };
    const edit = (change: object) =>
      service.update('1', 'seller-1', partialDto<Parameters<PartsService['update']>[2]>(change));

    beforeEach(() => mockPrisma.sparePart.findUnique.mockResolvedValue(owned));

    it('refuses a warranty switched on with no length', async () => {
      await expect(edit({ hasWarranty: true })).rejects.toMatchObject({
        response: { fieldErrors: [{ field: 'warrantyDuration', code: 'REQUIRED' }] },
      });
      expect(mockPrisma.sparePart.update).not.toHaveBeenCalled();
    });

    it('stores no length for a new ad without a warranty', async () => {
      const dto = partialDto<Parameters<PartsService['create']>[0]>({
        title: 'Part', dealType: 'SALE', condition: 'NEW', isOriginal: true, price: 100,
        governorateId: 1, wilayaId: 10, images: ['https://example.com/p.jpg'],
        hasWarranty: false, warrantyDuration: 'ONE_YEAR',
      });

      await service.create(dto, 'seller-1');

      expect(mockPrisma.sparePart.create.mock.calls[0][0].data.warrantyDuration).toBeUndefined();
    });

    it('drops the stored length when the warranty is switched off', async () => {
      mockPrisma.sparePart.findUnique.mockResolvedValue({ ...owned, warrantyDuration: 'ONE_YEAR' });

      await edit({ hasWarranty: false });

      expect(mockPrisma.sparePart.update.mock.calls[0][0].data).toMatchObject({
        hasWarranty: false,
        warrantyDuration: null,
      });
    });

    it('takes an edit that leaves the warranty of an older ad alone', async () => {
      await edit({ title: 'فلتر هواء أصلي' });

      expect(mockPrisma.sparePart.update).toHaveBeenCalled();
    });
  });

  describe('5-minute duplicate guard', () => {
    it('throws ConflictException when duplicate spare part is created within 5 minutes', async () => {
      mockPrisma.sparePart.findFirst.mockResolvedValueOnce({ id: 'existing-part' });
      const dto = partialDto<Parameters<PartsService['create']>[0]>({
        title: 'فلتر هواء أصلي',
        description: 'فلتر هواء جديد',
        partCategory: 'ENGINE',
        dealType: 'SALE',
        condition: 'NEW',
        isOriginal: true,
        price: 25,
        governorateId: 1,
        wilayaId: 101,
        images: ['https://example.com/p.jpg'],
      });

      await expect(service.create(dto, 'seller-1')).rejects.toThrow(
        new ConflictException('تم نشر إعلان مشابه جداً مؤخراً. يرجى الانتظار قليلاً.'),
      );
      expect(mockPrisma.sparePart.findFirst).toHaveBeenCalledWith({
        where: expect.objectContaining({
          sellerId: 'seller-1',
          title: 'فلتر هواء أصلي',
          description: 'فلتر هواء جديد',
          partCategory: 'ENGINE',
          price: new Prisma.Decimal(25),
          deletedAt: null,
          createdAt: { gte: expect.any(Date) },
        }),
      });
      expect(mockPrisma.sparePart.create).not.toHaveBeenCalled();
    });

    it('allows creation when no duplicate exists within 5 minutes', async () => {
      mockPrisma.sparePart.findFirst.mockResolvedValueOnce(null);
      const dto = partialDto<Parameters<PartsService['create']>[0]>({
        title: 'فلتر هواء أصلي',
        description: 'فلتر هواء جديد',
        partCategory: 'ENGINE',
        dealType: 'SALE',
        condition: 'NEW',
        isOriginal: true,
        price: 30,
        governorateId: 1,
        wilayaId: 101,
        images: ['https://example.com/p.jpg'],
      });

      await expect(service.create(dto, 'seller-1')).resolves.toBeDefined();
      expect(mockPrisma.sparePart.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('compatibleMakes normalization and filtering', () => {
    it('findAll builds where.compatibleMakes = { hasSome: [name, "all"] } for make', async () => {
      const query = partialDto<Parameters<PartsService['findAll']>[0]>({
        make: 'تويوتا',
      });

      await service.findAll(query);

      expect(mockPrisma.sparePart.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            compatibleMakes: { hasSome: ['Toyota', 'all'] },
          }),
        }),
      );
    });

    it('findAll returns an empty page without querying sparePart when filter make is unknown (no 400)', async () => {
      const query = partialDto<Parameters<PartsService['findAll']>[0]>({
        make: 'شفروليه',
        page: 2,
        limit: 10,
      });

      const res = await service.findAll(query);

      expect(res).toEqual({
        items: [],
        meta: { total: 0, page: 2, limit: 10, totalPages: 0 },
      });
      expect(mockPrisma.sparePart.findMany).not.toHaveBeenCalled();
      expect(mockPrisma.sparePart.count).not.toHaveBeenCalled();
    });

    it('findAll builds where.compatibleMakes = { hasSome: ["all"] } when make is "all"', async () => {
      const query = partialDto<Parameters<PartsService['findAll']>[0]>({
        make: 'all',
      });

      await service.findAll(query);

      expect(mockPrisma.sparePart.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            compatibleMakes: { hasSome: ['all'] },
          }),
        }),
      );
    });

    it('create stores normalized compatibleMakes (and [] when empty)', async () => {
      const dtoWithMakes = partialDto<Parameters<PartsService['create']>[0]>({
        title: 'فحمات فرامل',
        description: 'أصلية وكالة',
        partCategory: 'BRAKES',
        dealType: 'SALE',
        condition: 'NEW',
        isOriginal: true,
        price: 45,
        governorateId: 1,
        wilayaId: 101,
        compatibleMakes: ['cbrand_toyota_01', 'نيسان'],
        images: ['https://example.com/p.jpg'],
      });

      await service.create(dtoWithMakes, 'seller-1');

      expect(mockPrisma.sparePart.create).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            compatibleMakes: ['Toyota', 'Nissan'],
          }),
        }),
      );

      const dtoEmpty = partialDto<Parameters<PartsService['create']>[0]>({
        title: 'فحمات فرامل 2',
        description: 'أصلية وكالة',
        partCategory: 'BRAKES',
        dealType: 'SALE',
        condition: 'NEW',
        isOriginal: true,
        price: 45,
        governorateId: 1,
        wilayaId: 101,
        compatibleMakes: [],
        images: ['https://example.com/p.jpg'],
      });

      await service.create(dtoEmpty, 'seller-1');

      expect(mockPrisma.sparePart.create).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            compatibleMakes: [],
          }),
        }),
      );
    });

    it('update stores normalized compatibleMakes (and [] when empty)', async () => {
      const updateDto = partialDto<Parameters<PartsService['update']>[2]>({
        compatibleMakes: ['toyota', 'cbrand_nissan_02'],
      });

      await service.update('1', 'seller-1', updateDto);

      expect(mockPrisma.sparePart.update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            compatibleMakes: ['Toyota', 'Nissan'],
          }),
        }),
      );

      const clearDto = partialDto<Parameters<PartsService['update']>[2]>({
        compatibleMakes: [],
      });

      await service.update('1', 'seller-1', clearDto);

      expect(mockPrisma.sparePart.update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            compatibleMakes: [],
          }),
        }),
      );
    });
  });
});
