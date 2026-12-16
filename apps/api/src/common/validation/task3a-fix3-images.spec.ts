import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MAX_IMAGES_BY_SECTION } from '../options';
import { CreateListingDto } from '../../listings/dto/create-listing.dto';
import { CreateBusListingDto } from '../../buses/dto/create-bus-listing.dto';
import { CreateEquipmentListingDto } from '../../equipment/dto/create-equipment-listing.dto';
import { CreatePartDto } from '../../parts/dto/create-part.dto';
import { CreateServiceDto } from '../../services/dto/create-service.dto';
import { BusesService } from '../../buses/buses.service';
import { EquipmentListingsService } from '../../equipment/equipment-listings.service';
import { UploadImageManagerService } from '../../uploads/upload-image-manager.service';
import { PrismaService } from '../../prisma/prisma.service';
import { partialDto } from '../../../test/helpers/dto-builders';
import { createMockPrisma, createTypedMock } from '../../../test/helpers/mock-factory';
import { expectFieldErrors } from '../../../test/helpers/expect-field-errors';

function urls(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `https://example.com/img-${i}.jpg`);
}

describe('TASK 3a FIX 3: Bus create images, maxImages per section, and active last-image guard', () => {
  describe('maxImages per section on Create DTOs', () => {
    it('accepts maxImages and rejects maxImages + 1 on all 5 section create DTOs', async () => {
      const baseCar = {
        title: 'تويوتا كامري 2024',
        description: 'سيارة نظيفة جداً وممتازة',
        dealType: 'SALE',
        year: 2024,
        price: 10000,
        governorateId: 1,
        wilayaId: 1,
        brandId: 'b1',
        carModelId: 'm1',
      };
      expect(await validate(plainToInstance(CreateListingDto, { ...baseCar, images: urls(MAX_IMAGES_BY_SECTION.cars) }))).toHaveLength(0);
      expect((await validate(plainToInstance(CreateListingDto, { ...baseCar, images: urls(MAX_IMAGES_BY_SECTION.cars + 1) }))).find((e) => e.property === 'images')).toBeDefined();

      const baseBus = {
        title: 'حافلة كوستر',
        description: 'حافلة نظيفة جداً للنقل',
        dealType: 'SALE',
        busType: 'COASTER',
        make: 'Toyota',
        model: 'Coaster',
        year: 2024,
        capacity: 30,
        governorateId: 1,
        wilayaId: 1,
      };
      expect((await validate(plainToInstance(CreateBusListingDto, { ...baseBus }))).find((e) => e.property === 'images')).toBeDefined();
      expect((await validate(plainToInstance(CreateBusListingDto, { ...baseBus, images: [] }))).find((e) => e.property === 'images')).toBeDefined();
      expect(await validate(plainToInstance(CreateBusListingDto, { ...baseBus, images: urls(MAX_IMAGES_BY_SECTION.buses) }))).toHaveLength(0);
      expect((await validate(plainToInstance(CreateBusListingDto, { ...baseBus, images: urls(MAX_IMAGES_BY_SECTION.buses + 1) }))).find((e) => e.property === 'images')).toBeDefined();

      const baseEq = {
        title: 'حفار كاتربيلر',
        description: 'حفار بحالة ممتازة جداً',
        equipmentType: 'EXCAVATOR',
        dealType: 'SALE',
        make: 'CAT',
        model: '320',
        year: 2022,
        condition: 'USED',
        price: 15000,
        governorateId: 1,
        wilayaId: 1,
      };
      expect(await validate(plainToInstance(CreateEquipmentListingDto, { ...baseEq, images: urls(MAX_IMAGES_BY_SECTION.equipment) }))).toHaveLength(0);
      expect((await validate(plainToInstance(CreateEquipmentListingDto, { ...baseEq, images: urls(MAX_IMAGES_BY_SECTION.equipment + 1) }))).find((e) => e.property === 'images')).toBeDefined();

      const basePart = {
        title: 'فلتر هواء',
        description: 'فلتر هواء أصلي جديد',
        partCategory: 'ENGINE',
        dealType: 'SALE',
        condition: 'NEW',
        isOriginal: true,
        price: 25,
        governorateId: 1,
        wilayaId: 1,
      };
      expect(await validate(plainToInstance(CreatePartDto, { ...basePart, images: urls(MAX_IMAGES_BY_SECTION.parts) }))).toHaveLength(0);
      expect((await validate(plainToInstance(CreatePartDto, { ...basePart, images: urls(MAX_IMAGES_BY_SECTION.parts + 1) }))).find((e) => e.property === 'images')).toBeDefined();

      const baseSvc = {
        title: 'ورشة صيانة',
        description: 'ورشة صيانة متكاملة لجميع السيارات',
        serviceType: 'MAINTENANCE',
        providerType: 'WORKSHOP',
        providerName: 'ورشة الخليج',
        priceFrom: 15,
        governorateId: 1,
        wilayaId: 1,
      };
      expect(await validate(plainToInstance(CreateServiceDto, { ...baseSvc, images: urls(MAX_IMAGES_BY_SECTION.services) }))).toHaveLength(0);
      expect((await validate(plainToInstance(CreateServiceDto, { ...baseSvc, images: urls(MAX_IMAGES_BY_SECTION.services + 1) }))).find((e) => e.property === 'images')).toBeDefined();
    });
  });

  describe('BusesService create transaction & image limits', () => {
    const makeBusesService = (createImpl?: jest.Mock) => {
      const busRows: unknown[] = [];
      const txBusCreate =
        createImpl ??
        jest.fn(async (args: { data: Record<string, unknown> }) => {
          busRows.push(args.data);
          return { id: 'bus-1', ...args.data };
        });
      const prisma: Record<string, unknown> = {
        busListing: {
          findFirst: jest.fn().mockResolvedValue(null),
          findUnique: jest.fn().mockResolvedValue({ id: 'bus-1', userId: 'u1', status: 'ACTIVE' }),
          create: txBusCreate,
        },
        busListingImage: {
          count: jest.fn().mockResolvedValue(MAX_IMAGES_BY_SECTION.buses),
          findUnique: jest.fn(),
        },
        $executeRaw: jest.fn().mockResolvedValue(1),
        outboxEvent: { create: jest.fn() },
      };
      prisma.$transaction = jest.fn(async (cb: unknown) => {
        if (typeof cb === 'function') return cb(prisma);
        if (Array.isArray(cb)) return Promise.all(cb);
        return undefined;
      });
      const service = new BusesService(
        createTypedMock<ConstructorParameters<typeof BusesService>[0]>({
          validateLocationPair: jest.fn(),
          syncLocation: jest.fn(),
        }),
        createMockPrisma<PrismaService>(prisma),
        createTypedMock<ConstructorParameters<typeof BusesService>[2]>({
          delPattern: jest.fn(),
          del: jest.fn(),
        }),
        createTypedMock<ConstructorParameters<typeof BusesService>[3]>({ emit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof BusesService>[4]>({ assertCanPublish: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof BusesService>[5]>({ assertWithinLimit: jest.fn() }),
      );
      return { service, prisma, txBusCreate, busRows };
    };

    it('creates bus and BusImage rows in one transaction and rolls back cleanly if image write fails', async () => {
      const { service, txBusCreate } = makeBusesService();
      const base = {
        title: 'حافلة كوستر',
        description: 'حافلة نظيفة جداً للنقل',
        dealType: 'SALE' as const,
        busType: 'COASTER' as const,
        make: 'Toyota',
        model: 'Coaster',
        year: 2024,
        capacity: 30,
        price: 18000,
        condition: 'NEW' as const,
        governorateId: 1,
        wilayaId: 1,
        images: ['https://example.com/1.jpg', 'https://example.com/2.jpg'],
      };

      await expect(service.create(partialDto<CreateBusListingDto>(base), 'u1')).resolves.toBeDefined();
      expect(txBusCreate.mock.calls[0][0].data.images).toEqual({
        create: [
          { url: 'https://example.com/1.jpg', order: 0, isPrimary: true },
          { url: 'https://example.com/2.jpg', order: 1, isPrimary: false },
        ],
      });

      const failing = makeBusesService(
        jest.fn().mockRejectedValue(new Error('image insert failed')),
      );
      await expect(failing.service.create(partialDto<CreateBusListingDto>(base), 'u1')).rejects.toThrow(
        'image insert failed',
      );
      expect(failing.busRows).toHaveLength(0);
    });

    it('rejects addImages beyond maxImages.buses (10) -> 400', async () => {
      const { service } = makeBusesService();
      try {
        await service.addImages('bus-1', 'u1', ['https://example.com/extra.jpg']);
        fail('Expected BadRequestException');
      } catch (e) {
        expectFieldErrors(e, [{ field: 'images', code: 'OUT_OF_RANGE' }]);
      }
    });

    it('rejects deleting the last image of an ACTIVE bus -> 400 images REQUIRED', async () => {
      const { service, prisma } = makeBusesService();
      (prisma.busListingImage as { findUnique: jest.Mock }).findUnique.mockResolvedValue({
        id: 'img-1',
        busListingId: 'bus-1',
        busListing: { userId: 'u1', status: 'ACTIVE' },
      });
      (prisma.busListingImage as { count: jest.Mock }).count.mockResolvedValue(1);

      try {
        await service.removeImage('img-1', 'u1');
        fail('Expected BadRequestException');
      } catch (e) {
        expectFieldErrors(e, [{ field: 'images', code: 'REQUIRED' }]);
      }
    });
  });

  describe('UploadImageManagerService & EquipmentListingsService attach/delete guards', () => {
    it('rejects deleting last image of ACTIVE listing across cars, buses, equipment, parts, services', async () => {
      const prisma: Record<string, unknown> = {
        listingImage: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'i1',
            listingId: 'l1',
            url: '/uploads/c.jpg',
            isPrimary: true,
            listing: { id: 'l1', sellerId: 'u1', status: 'ACTIVE', dealType: 'SALE' },
          }),
          count: jest.fn().mockResolvedValue(1),
        },
        sparePartImage: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'i2',
            sparePartId: 'p1',
            url: '/uploads/p.jpg',
            isPrimary: true,
            sparePart: { id: 'p1', sellerId: 'u1', deletedAt: null, status: 'ACTIVE' },
          }),
          count: jest.fn().mockResolvedValue(1),
        },
        carServiceImage: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'i3',
            carServiceId: 's1',
            url: '/uploads/s.jpg',
            isPrimary: true,
            carService: { id: 's1', userId: 'u1', deletedAt: null, status: 'ACTIVE' },
          }),
          count: jest.fn().mockResolvedValue(1),
        },
        busListingImage: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'i4',
            busListingId: 'b1',
            url: '/uploads/b.jpg',
            isPrimary: true,
            busListing: { id: 'b1', userId: 'u1', deletedAt: null, status: 'ACTIVE' },
          }),
          count: jest.fn().mockResolvedValue(1),
        },
        equipmentListingImage: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'i5',
            equipmentListingId: 'e1',
            url: '/uploads/e.jpg',
            isPrimary: true,
            equipmentListing: {
              id: 'e1',
              userId: 'u1',
              deletedAt: null,
              status: 'ACTIVE',
              dealType: 'SALE',
            },
          }),
          count: jest.fn().mockResolvedValue(1),
        },
        $executeRaw: jest.fn().mockResolvedValue(1),
      };
      prisma.$transaction = jest.fn(async (cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma));

      const mgr = new UploadImageManagerService(
        createMockPrisma<PrismaService>(prisma),
        createTypedMock<ConstructorParameters<typeof UploadImageManagerService>[1]>({ deleteFile: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof UploadImageManagerService>[2]>({
          del: jest.fn(),
          delPattern: jest.fn(),
        }),
      );

      for (const call of [
        () => mgr.removeImageFromListing('i1', 'u1'),
        () => mgr.removeImageFromPart('i2', 'u1'),
        () => mgr.removeImageFromService('i3', 'u1'),
        () => mgr.removeImageFromBus('i4', 'u1'),
        () => mgr.removeImageFromEquipment('i5', 'u1'),
      ]) {
        try {
          await call();
          fail('Expected BadRequestException');
        } catch (e) {
          expectFieldErrors(e, [{ field: 'images', code: 'REQUIRED' }]);
        }
      }

      const eqSvc = new EquipmentListingsService(
        createTypedMock<ConstructorParameters<typeof EquipmentListingsService>[0]>({
          validateLocationPair: jest.fn(),
          syncLocation: jest.fn(),
        }),
        createMockPrisma<PrismaService>(prisma),
        createTypedMock<ConstructorParameters<typeof EquipmentListingsService>[2]>({ emit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof EquipmentListingsService>[3]>({
          assertCanPublish: jest.fn(),
        }),
        createTypedMock<ConstructorParameters<typeof EquipmentListingsService>[4]>({
          assertWithinLimit: jest.fn(),
        }),
        createTypedMock<ConstructorParameters<typeof EquipmentListingsService>[5]>({
          recordView: jest.fn(),
        }),
      );
      try {
        await eqSvc.removeImage('i5', 'u1');
        fail('Expected BadRequestException');
      } catch (e) {
        expectFieldErrors(e, [{ field: 'images', code: 'REQUIRED' }]);
      }
    });

    it('rejects addImageToPart at MAX_IMAGES_BY_SECTION.parts (10)', async () => {
      const prisma = {
        sparePart: {
          findFirst: jest.fn().mockResolvedValue({ id: 'p1', sellerId: 'u1', deletedAt: null }),
        },
        sparePartImage: {
          count: jest.fn().mockResolvedValue(MAX_IMAGES_BY_SECTION.parts),
        },
      };
      const mgr = new UploadImageManagerService(
        createMockPrisma<PrismaService>(prisma),
        createTypedMock<ConstructorParameters<typeof UploadImageManagerService>[1]>({ deleteFile: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof UploadImageManagerService>[2]>({
          del: jest.fn(),
          delPattern: jest.fn(),
        }),
      );

      try {
        await mgr.addImageToPart('p1', 'u1', 'https://example.com/p.jpg', false);
        fail('Expected BadRequestException');
      } catch (e) {
        expectFieldErrors(e, [{ field: 'images', code: 'OUT_OF_RANGE' }]);
      }
    });
  });
});
