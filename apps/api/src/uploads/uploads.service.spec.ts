import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException, ForbiddenException } from '@nestjs/common';
import { UploadsService } from './uploads.service';
import { UploadFileStorageService } from './upload-file-storage.service';
import { UploadImageManagerService } from './upload-image-manager.service';
import { UPLOADS_ROOT } from './uploads-dir';
import { PrismaService } from '../prisma/prisma.service';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { RedisService } from '../redis/redis.service';
import { invalidInput } from '../../test/helpers/invalid-input';

const mockPrisma = {
  outboxEvent: { create: jest.fn().mockResolvedValue({}) },
  listing: { findUnique: jest.fn() },
  listingImage: {
    aggregate: jest.fn(),
    count: jest.fn(),
    create: jest.fn(),
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    delete: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  sparePart: { findUnique: jest.fn(), findFirst: jest.fn() },
  sparePartImage: {
    aggregate: jest.fn(),
    count: jest.fn(),
    create: jest.fn(),
    updateMany: jest.fn(),
  },
  carService: { findUnique: jest.fn(), findFirst: jest.fn() },
  carServiceImage: {
    aggregate: jest.fn(),
    count: jest.fn(),
    create: jest.fn(),
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    delete: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  $executeRaw: jest.fn().mockResolvedValue(1),
  $transaction: jest.fn().mockImplementation(async (args) => {
    if (typeof args === 'function') {
      return await args(mockPrisma);
    }
    return Promise.all(args);
  }),
};

const mockCloudinary = {
  upload: jest.fn().mockResolvedValue({ secure_url: 'https://res.cloudinary.com/test/image.jpg', public_id: 'carone/listings/abc' }),
  delete: jest.fn().mockResolvedValue(undefined),
};

const mockRedis = {
  del: jest.fn().mockResolvedValue(1),
  delPattern: jest.fn().mockResolvedValue(undefined),
};

describe('UploadsService', () => {
  let service: UploadsService;
  let imageManager: UploadImageManagerService;
  let tempUploadsDir: string;

  beforeEach(async () => {
    jest.clearAllMocks();
    // Ensure local storage fallback
    delete process.env.CLOUDINARY_CLOUD_NAME;
    tempUploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'souqone-uploads-spec-'));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UploadsService,
        UploadFileStorageService,
        UploadImageManagerService,
        { provide: UPLOADS_ROOT, useValue: tempUploadsDir },
        { provide: PrismaService, useValue: mockPrisma },
        { provide: CloudinaryService, useValue: mockCloudinary },
        { provide: RedisService, useValue: mockRedis },
      ],
    }).compile();

    service = module.get<UploadsService>(UploadsService);
    imageManager = module.get<UploadImageManagerService>(UploadImageManagerService);
  });

  afterEach(() => {
    fs.rmSync(tempUploadsDir, { recursive: true, force: true });
  });

  describe('uploadFile', () => {
    it('should reject files with unsupported mime type', async () => {
      const file = { mimetype: 'application/pdf', size: 1000, buffer: Buffer.alloc(0), originalname: 'test.pdf' } as Express.Multer.File;

      await expect(service.uploadFile(file)).rejects.toThrow(BadRequestException);
    });

    it('should reject files exceeding size limit', async () => {
      const file = { mimetype: 'image/jpeg', size: 11 * 1024 * 1024, buffer: Buffer.alloc(0), originalname: 'big.jpg' } as Express.Multer.File;

      await expect(service.uploadFile(file)).rejects.toThrow(BadRequestException);
    });

    it('should reject when no file provided', async () => {
      await expect(service.uploadFile(invalidInput<Express.Multer.File>(null, 'null file rejection test'))).rejects.toThrow(BadRequestException);
    });
  });

  describe('addImageToListing', () => {
    it('should add image to listing', async () => {
      mockPrisma.listing.findUnique.mockResolvedValue({ id: 'listing-1', sellerId: 'user-1' });
      mockPrisma.listingImage.aggregate.mockResolvedValue({ _max: { order: 0 } });
      mockPrisma.listingImage.count.mockResolvedValue(1);
      mockPrisma.listingImage.create.mockResolvedValue({ id: 'img-1', url: 'http://test.com/img.jpg' });

      const result = await service.addImageToListing('listing-1', 'user-1', 'http://test.com/img.jpg', false);
      expect(result.id).toBe('img-1');
    });

    it('should throw if listing not found', async () => {
      mockPrisma.listing.findUnique.mockResolvedValue(null);

      await expect(
        service.addImageToListing('nonexistent', 'user-1', 'http://test.com/img.jpg', false),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw if user is not the seller', async () => {
      mockPrisma.listing.findUnique.mockResolvedValue({ id: 'listing-1', sellerId: 'other-user' });

      await expect(
        service.addImageToListing('listing-1', 'user-1', 'http://test.com/img.jpg', false),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('removeImageFromListing', () => {
    it('should remove image and reassign primary', async () => {
      mockPrisma.listingImage.findUnique.mockResolvedValue({
        id: 'img-1',
        url: 'http://localhost:4000/uploads/test.jpg',
        isPrimary: true,
        listing: { sellerId: 'user-1', id: 'listing-1' },
      });
      mockPrisma.listingImage.delete.mockResolvedValue({});
      mockPrisma.listingImage.findFirst.mockResolvedValue({ id: 'img-2' });
      mockPrisma.listingImage.update.mockResolvedValue({});

      const result = await service.removeImageFromListing('img-1', 'user-1');
      expect(result.message).toContain('حذف');
    });

    it('should throw if image not found', async () => {
      mockPrisma.listingImage.findUnique.mockResolvedValue(null);

      await expect(service.removeImageFromListing('nonexistent', 'user-1')).rejects.toThrow(NotFoundException);
    });
  });

  describe('UploadImageManagerService - listing cache invalidation', () => {
    it('should invalidate listing caches after addImageToListing succeeds (asserting call order)', async () => {
      const callOrder: string[] = [];
      mockPrisma.listing.findUnique.mockResolvedValue({ id: 'listing-1', sellerId: 'user-1' });
      mockPrisma.listingImage.aggregate.mockResolvedValue({ _max: { order: 0 } });
      mockPrisma.listingImage.count.mockResolvedValue(1);
      mockPrisma.listingImage.create.mockImplementation(async () => {
        callOrder.push('db');
        return { id: 'img-1', url: 'http://test.com/img.jpg' };
      });
      mockRedis.del.mockImplementation(async () => {
        callOrder.push('redis.del');
        return 1;
      });
      mockRedis.delPattern.mockImplementation(async () => {
        callOrder.push('redis.delPattern');
        return undefined;
      });

      await imageManager.addImageToListing('listing-1', 'user-1', 'http://test.com/img.jpg', false);

      expect(callOrder).toEqual(['db', 'redis.del', 'redis.delPattern']);
      expect(mockRedis.del).toHaveBeenCalledWith('listing:listing-1');
      expect(mockRedis.delPattern).toHaveBeenCalledWith('listings:*');
    });

    it('should invalidate listing caches after removeImageFromListing succeeds (asserting call order)', async () => {
      const callOrder: string[] = [];
      mockPrisma.listingImage.findUnique.mockResolvedValue({
        id: 'img-1',
        listingId: 'listing-1',
        url: 'http://localhost:4000/uploads/test.jpg',
        isPrimary: false,
        listing: { sellerId: 'user-1', id: 'listing-1' },
      });
      mockPrisma.listingImage.delete.mockImplementation(async () => {
        callOrder.push('db.delete');
        return {};
      });
      mockRedis.del.mockImplementation(async () => {
        callOrder.push('redis.del');
        return 1;
      });
      mockRedis.delPattern.mockImplementation(async () => {
        callOrder.push('redis.delPattern');
        return undefined;
      });

      await imageManager.removeImageFromListing('img-1', 'user-1');

      expect(callOrder).toEqual(['db.delete', 'redis.del', 'redis.delPattern']);
      expect(mockRedis.del).toHaveBeenCalledWith('listing:listing-1');
      expect(mockRedis.delPattern).toHaveBeenCalledWith('listings:*');
    });

    it('should invalidate listing caches after reorderImages succeeds (asserting call order)', async () => {
      const callOrder: string[] = [];
      mockPrisma.listing.findUnique.mockResolvedValue({ id: 'listing-1', sellerId: 'user-1' });
      mockPrisma.listingImage.findMany.mockResolvedValue([
        { listingId: 'listing-1' },
        { listingId: 'listing-1' },
      ]);
      mockPrisma.listingImage.update.mockImplementation(async () => {
        callOrder.push('db.update');
        return {};
      });
      mockRedis.del.mockImplementation(async () => {
        callOrder.push('redis.del');
        return 1;
      });
      mockRedis.delPattern.mockImplementation(async () => {
        callOrder.push('redis.delPattern');
        return undefined;
      });

      await imageManager.reorderImages('listing-1', 'user-1', ['img-1', 'img-2']);

      expect(callOrder).toContain('db.update');
      expect(callOrder.indexOf('db.update')).toBeLessThan(callOrder.indexOf('redis.del'));
      expect(callOrder.indexOf('redis.del')).toBeLessThan(callOrder.indexOf('redis.delPattern'));
      expect(mockRedis.del).toHaveBeenCalledWith('listing:listing-1');
      expect(mockRedis.delPattern).toHaveBeenCalledWith('listings:*');
    });

    it('should not throw if Redis cache invalidation fails', async () => {
      mockPrisma.listing.findUnique.mockResolvedValue({ id: 'listing-1', sellerId: 'user-1' });
      mockPrisma.listingImage.aggregate.mockResolvedValue({ _max: { order: 0 } });
      mockPrisma.listingImage.count.mockResolvedValue(1);
      mockPrisma.listingImage.create.mockResolvedValue({ id: 'img-1', url: 'http://test.com/img.jpg' });

      mockRedis.del.mockRejectedValueOnce(new Error('Redis connection timed out'));

      await expect(
        imageManager.addImageToListing('listing-1', 'user-1', 'http://test.com/img.jpg', false),
      ).resolves.toBeDefined();
    });

    it('regression: addImageToPart invalidates sparePart:similar:* without touching Cars listing caches', async () => {
      mockPrisma.sparePart.findFirst.mockResolvedValue({ id: 'part-1', sellerId: 'user-1' });
      mockPrisma.sparePartImage.aggregate.mockResolvedValue({ _max: { order: 0 } });
      mockPrisma.sparePartImage.count.mockResolvedValue(0);
      mockPrisma.sparePartImage.create.mockResolvedValue({ id: 'pi-1' });

      await imageManager.addImageToPart('part-1', 'user-1', 'http://test.com/part.jpg', true);

      expect(mockRedis.del).not.toHaveBeenCalled();
      expect(mockRedis.delPattern).toHaveBeenCalledWith('sparePart:similar:*');
      expect(mockRedis.delPattern).not.toHaveBeenCalledWith('listings:*');
    });

    describe('addImageToPart (D-224)', () => {
      it('should throw NotFoundException if spare part does not exist or is soft-deleted', async () => {
        mockPrisma.sparePart.findFirst.mockResolvedValue(null);

        await expect(
          imageManager.addImageToPart('non-existent', 'user-1', 'https://res.cloudinary.com/img.jpg', false),
        ).rejects.toThrow(NotFoundException);
      });

      it('should throw ForbiddenException if user is not the part seller', async () => {
        mockPrisma.sparePart.findFirst.mockResolvedValue({ id: 'part-1', sellerId: 'other-user' });

        await expect(
          imageManager.addImageToPart('part-1', 'attacker-user', 'https://res.cloudinary.com/img.jpg', false),
        ).rejects.toThrow(ForbiddenException);
      });

      it('should successfully attach image and set isPrimary true if first image', async () => {
        mockPrisma.sparePart.findFirst.mockResolvedValue({ id: 'part-1', sellerId: 'user-1' });
        mockPrisma.sparePartImage.aggregate.mockResolvedValue({ _max: { order: null } });
        mockPrisma.sparePartImage.count.mockResolvedValue(0);
        mockPrisma.sparePartImage.create.mockResolvedValue({
          id: 'img-1',
          url: 'https://res.cloudinary.com/img.jpg',
          order: 0,
          isPrimary: true,
          sparePartId: 'part-1',
        });

        const result = await imageManager.addImageToPart(
          'part-1',
          'user-1',
          'https://res.cloudinary.com/img.jpg',
          false,
        );

        expect(result).toBeDefined();
        expect(mockPrisma.sparePartImage.create).toHaveBeenCalledWith({
          data: {
            url: 'https://res.cloudinary.com/img.jpg',
            order: 0,
            isPrimary: true,
            sparePartId: 'part-1',
          },
        });
      });
    });
  });

  describe('addImageToService (D-221)', () => {
    it('(a) owner can attach image by URL; order and primary computed', async () => {
      mockPrisma.carService.findFirst.mockResolvedValue({ id: 'service-1', userId: 'user-1', deletedAt: null });
      mockPrisma.carServiceImage.count.mockResolvedValue(2);
      mockPrisma.carServiceImage.aggregate.mockResolvedValue({ _max: { order: 1 } });
      mockPrisma.carServiceImage.create.mockResolvedValue({
        id: 'img-3',
        url: 'https://res.cloudinary.com/test.jpg',
        order: 2,
        isPrimary: false,
        carServiceId: 'service-1',
      });

      const result = await service.addImageToService(
        'service-1',
        'user-1',
        'https://res.cloudinary.com/test.jpg',
        false,
      );

      expect(result.id).toBe('img-3');
      expect(mockPrisma.carServiceImage.create).toHaveBeenCalledWith({
        data: {
          url: 'https://res.cloudinary.com/test.jpg',
          order: 2,
          isPrimary: false,
          carServiceId: 'service-1',
        },
      });
      expect(mockRedis.del).toHaveBeenCalledWith('carService:detail:service-1');
      expect(mockRedis.delPattern).toHaveBeenCalledWith('carService:list:*');
    });

    it('(b) auto-sets primary if imageCount === 0 even when isPrimary is false', async () => {
      mockPrisma.carService.findFirst.mockResolvedValue({ id: 'service-1', userId: 'user-1', deletedAt: null });
      mockPrisma.carServiceImage.count.mockResolvedValue(0);
      mockPrisma.carServiceImage.aggregate.mockResolvedValue({ _max: { order: null } });
      mockPrisma.carServiceImage.create.mockResolvedValue({
        id: 'img-1',
        url: 'https://res.cloudinary.com/first.jpg',
        order: 0,
        isPrimary: true,
        carServiceId: 'service-1',
      });

      await service.addImageToService(
        'service-1',
        'user-1',
        'https://res.cloudinary.com/first.jpg',
        false,
      );

      expect(mockPrisma.carServiceImage.create).toHaveBeenCalledWith({
        data: {
          url: 'https://res.cloudinary.com/first.jpg',
          order: 0,
          isPrimary: true,
          carServiceId: 'service-1',
        },
      });
    });

    it('(c) unsets existing primary when isPrimary is true', async () => {
      mockPrisma.carService.findFirst.mockResolvedValue({ id: 'service-1', userId: 'user-1', deletedAt: null });
      mockPrisma.carServiceImage.count.mockResolvedValue(3);
      mockPrisma.carServiceImage.aggregate.mockResolvedValue({ _max: { order: 2 } });
      mockPrisma.carServiceImage.create.mockResolvedValue({
        id: 'img-4',
        url: 'https://res.cloudinary.com/new-primary.jpg',
        order: 3,
        isPrimary: true,
        carServiceId: 'service-1',
      });

      await service.addImageToService(
        'service-1',
        'user-1',
        'https://res.cloudinary.com/new-primary.jpg',
        true,
      );

      expect(mockPrisma.carServiceImage.updateMany).toHaveBeenCalledWith({
        where: { carServiceId: 'service-1' },
        data: { isPrimary: false },
      });
      expect(mockPrisma.carServiceImage.create).toHaveBeenCalledWith({
        data: {
          url: 'https://res.cloudinary.com/new-primary.jpg',
          order: 3,
          isPrimary: true,
          carServiceId: 'service-1',
        },
      });
    });

    it('(d) non-owner throws 403 ForbiddenException', async () => {
      mockPrisma.carService.findFirst.mockResolvedValue({ id: 'service-1', userId: 'other-user', deletedAt: null });

      await expect(
        service.addImageToService('service-1', 'user-1', 'https://res.cloudinary.com/test.jpg', false),
      ).rejects.toThrow(new ForbiddenException('لا يمكنك تعديل إعلان غيرك'));
    });

    it('(e) non-existent service throws 404 NotFoundException', async () => {
      mockPrisma.carService.findFirst.mockResolvedValue(null);

      await expect(
        service.addImageToService('missing-service', 'user-1', 'https://res.cloudinary.com/test.jpg', false),
      ).rejects.toThrow(new NotFoundException('الخدمة غير موجودة'));
    });

    it('(f) limit enforced: 10 images max throws BadRequestException', async () => {
      mockPrisma.carService.findFirst.mockResolvedValue({ id: 'service-1', userId: 'user-1', deletedAt: null });
      mockPrisma.carServiceImage.count.mockResolvedValue(10);

      await expect(
        service.addImageToService('service-1', 'user-1', 'https://res.cloudinary.com/test.jpg', false),
      ).rejects.toThrow(new BadRequestException('لا يمكن إضافة أكثر من 10 صور'));
    });
  });

  describe('D-460 Fix 3: getListingImages visibility gate', () => {
    it('returns images for an ACTIVE visible listing', async () => {
      mockPrisma.listing.findUnique.mockResolvedValueOnce({
        id: 'listing-1',
        status: 'ACTIVE',
        sellerId: 'seller-1',
        hiddenByOwnerStatus: false,
        hiddenByModeration: false,
      });
      mockPrisma.listingImage.findMany.mockResolvedValueOnce([{ id: 'img-1', url: 'https://img.test/1.jpg' }]);

      const res = await service.getListingImages('listing-1');
      expect(res).toEqual([{ id: 'img-1', url: 'https://img.test/1.jpg' }]);
    });

    it('throws NotFoundException for non-existent or soft-deleted listing', async () => {
      mockPrisma.listing.findUnique.mockResolvedValueOnce(null);

      await expect(service.getListingImages('deleted-listing')).rejects.toThrow(NotFoundException);
      expect(mockPrisma.listingImage.findMany).not.toHaveBeenCalled();
    });

    it('throws NotFoundException for hiddenByModeration listing', async () => {
      mockPrisma.listing.findUnique.mockResolvedValueOnce({
        id: 'listing-mod',
        status: 'ACTIVE',
        sellerId: 'seller-1',
        hiddenByOwnerStatus: false,
        hiddenByModeration: true,
      });

      await expect(service.getListingImages('listing-mod')).rejects.toThrow(NotFoundException);
      expect(mockPrisma.listingImage.findMany).not.toHaveBeenCalled();
    });

    it('throws NotFoundException for hiddenByOwnerStatus listing to public viewer, allows owner', async () => {
      mockPrisma.listing.findUnique.mockResolvedValueOnce({
        id: 'listing-hidden',
        status: 'ACTIVE',
        sellerId: 'seller-1',
        hiddenByOwnerStatus: true,
        hiddenByModeration: false,
      });

      await expect(service.getListingImages('listing-hidden')).rejects.toThrow(NotFoundException);

      mockPrisma.listing.findUnique.mockResolvedValueOnce({
        id: 'listing-hidden',
        status: 'ACTIVE',
        sellerId: 'seller-1',
        hiddenByOwnerStatus: true,
        hiddenByModeration: false,
      });
      mockPrisma.listingImage.findMany.mockResolvedValueOnce([{ id: 'img-own' }]);

      const ownerRes = await service.getListingImages('listing-hidden', { sub: 'seller-1', role: 'USER' });
      expect(ownerRes).toEqual([{ id: 'img-own' }]);
    });
  });
});
