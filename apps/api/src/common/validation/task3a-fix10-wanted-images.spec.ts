import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { MAX_IMAGES_BY_SECTION } from '../options';
import { createAppValidationPipe } from '../pipes/validation-field-errors';
import { CreateListingDto } from '../../listings/dto/create-listing.dto';
import { CreateEquipmentListingDto } from '../../equipment/dto/create-equipment-listing.dto';
import { CreatePartDto } from '../../parts/dto/create-part.dto';
import { ListingsService } from '../../listings/listings.service';
import { EquipmentListingsService } from '../../equipment/equipment-listings.service';
import { PartsService } from '../../parts/parts.service';
import { UploadImageManagerService } from '../../uploads/upload-image-manager.service';
import { PrismaService } from '../../prisma/prisma.service';
import { partialDto } from '../../../test/helpers/dto-builders';
import { createMockPrisma, createTypedMock } from '../../../test/helpers/mock-factory';
import { expectFieldErrors } from '../../../test/helpers/expect-field-errors';
import { mockStoredFiles } from '../../../test/helpers/stored-files';

describe('TASK 3a FIX 10: WANTED images optional (cars, equipment, parts) & dealType PATCH guard', () => {
  const pipe = createAppValidationPipe();

  describe('N1: Create DTO & Service rules for WANTED (0..max) vs SALE (1..max)', () => {
    it('Parts CreatePartDto + PartsService.create: WANTED allows 0 and 2 images (in order), SALE rejects 0 images', async () => {
      const basePart = {
        title: 'فلتر هواء مطلوب',
        description: 'مطلوب فلتر هواء أصلي بحالة ممتازة',
        partCategory: 'ENGINE' as const,
        condition: 'NEW' as const,
        isOriginal: true,
        price: 25,
        governorateId: 1,
        wilayaId: 1,
      };

      const wantedZero = await pipe.transform(
        { ...basePart, dealType: 'WANTED' },
        { type: 'body', metatype: CreatePartDto },
      );
      expect(wantedZero).toMatchObject({ dealType: 'WANTED' });

      const wantedTwo = await pipe.transform(
        { ...basePart, dealType: 'WANTED', images: ['/uploads/p1.jpg', '/uploads/p2.jpg'] },
        { type: 'body', metatype: CreatePartDto },
      );
      expect(wantedTwo).toMatchObject({ dealType: 'WANTED', images: ['/uploads/p1.jpg', '/uploads/p2.jpg'] });

      const saleMissingImagesDto = await pipe.transform(
        { ...basePart, dealType: 'SALE' },
        { type: 'body', metatype: CreatePartDto },
      );
      expect(saleMissingImagesDto).toMatchObject({ dealType: 'SALE' });

      const createdPayloads: Array<Record<string, unknown>> = [];
      const prisma: Record<string, unknown> = {
        sparePart: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn(async (args: { data: Record<string, unknown> }) => {
            createdPayloads.push(args.data);
            return { id: 'part-1', ...args.data };
          }),
        },
        outboxEvent: { create: jest.fn() },
      };
      prisma.$transaction = jest.fn(async (cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma));

      const svc = new PartsService(
        createTypedMock<ConstructorParameters<typeof PartsService>[0]>({
          validateLocationPair: jest.fn(),
        }),
        createMockPrisma<PrismaService>(prisma),
        createTypedMock<ConstructorParameters<typeof PartsService>[2]>({ emit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof PartsService>[3]>({
          assertCanPublish: jest.fn().mockResolvedValue(undefined),
        }),
        createTypedMock<ConstructorParameters<typeof PartsService>[4]>({
          assertWithinLimit: jest.fn().mockResolvedValue(undefined),
        }),
        createTypedMock<ConstructorParameters<typeof PartsService>[5]>({
          normalize: jest.fn().mockResolvedValue([]),
        }),
        mockStoredFiles(),
        createTypedMock<NonNullable<ConstructorParameters<typeof PartsService>[7]>>({
          delPattern: jest.fn(),
        }),
      );

      await expect(
        svc.create(partialDto<CreatePartDto>({ ...basePart, dealType: 'WANTED', images: [] }), 'u1'),
      ).resolves.toBeDefined();
      expect(createdPayloads[0].images).toBeUndefined();

      await expect(
        svc.create(
          partialDto<CreatePartDto>({
            ...basePart,
            dealType: 'WANTED',
            images: ['/uploads/p1.jpg', '/uploads/p2.jpg'],
          }),
          'u1',
        ),
      ).resolves.toBeDefined();
      expect(createdPayloads[1].images).toEqual({
        create: [
          { url: '/uploads/p1.jpg', order: 0, isPrimary: true },
          { url: '/uploads/p2.jpg', order: 1, isPrimary: false },
        ],
      });

      try {
        await svc.create(partialDto<CreatePartDto>({ ...basePart, dealType: 'SALE' }), 'u1');
        fail('Expected BadRequestException');
      } catch (err) {
        expectFieldErrors(err, [{ field: 'images', code: 'REQUIRED' }]);
      }
    });

    it('O1 ValidationPipe parity (cars, equipment, parts): WANTED rejects non-array, non-string, >max; allows missing', async () => {
      const baseBySection = [
        {
          name: 'parts',
          metatype: CreatePartDto,
          max: MAX_IMAGES_BY_SECTION.parts,
          base: {
            title: 'فلتر هواء مطلوب',
            description: 'مطلوب فلتر هواء أصلي بحالة ممتازة',
            partCategory: 'ENGINE',
            dealType: 'WANTED',
            condition: 'NEW',
            isOriginal: true,
            price: 25,
            governorateId: 1,
            wilayaId: 1,
          },
        },
        {
          name: 'cars',
          metatype: CreateListingDto,
          max: MAX_IMAGES_BY_SECTION.cars,
          base: {
            title: 'مطلوب تويوتا كامري',
            description: 'مطلوب سيارة نظيفة جداً وممتازة',
            dealType: 'WANTED',
            year: 2024,
            isPriceNegotiable: true,
            governorateId: 1,
            wilayaId: 1,
            brandId: 'b1',
            carModelId: 'm1',
          },
        },
        {
          name: 'equipment',
          metatype: CreateEquipmentListingDto,
          max: MAX_IMAGES_BY_SECTION.equipment,
          base: {
            title: 'حفار كاتربيلر مطلوب',
            description: 'مطلوب حفار بحالة ممتازة للعمل',
            equipmentType: 'EXCAVATOR',
            dealType: 'WANTED',
            budgetMax: 20000,
            quantity: 1,
            governorateId: 1,
            wilayaId: 1,
          },
        },
      ] as const;

      for (const entry of baseBySection) {
        await expect(
          pipe.transform({ ...entry.base }, { type: 'body', metatype: entry.metatype }),
        ).resolves.toBeDefined();

        try {
          await pipe.transform(
            { ...entry.base, images: 'abc' },
            { type: 'body', metatype: entry.metatype },
          );
          fail(`Expected BadRequestException for ${entry.name} images="abc"`);
        } catch (err) {
          expect(err).toBeInstanceOf(BadRequestException);
        }

        try {
          await pipe.transform(
            { ...entry.base, images: [123] },
            { type: 'body', metatype: entry.metatype },
          );
          fail(`Expected BadRequestException for ${entry.name} images=[123]`);
        } catch (err) {
          expect(err).toBeInstanceOf(BadRequestException);
        }

        const tooMany = Array.from({ length: entry.max + 1 }, (_, i) => `/uploads/img-${i}.jpg`);
        try {
          await pipe.transform(
            { ...entry.base, images: tooMany },
            { type: 'body', metatype: entry.metatype },
          );
          fail(`Expected BadRequestException for ${entry.name} images=${entry.max + 1}`);
        } catch (err) {
          expectFieldErrors(err, [{ field: 'images', code: 'TOO_LONG' }]);
        }
      }
    });

    it('Cars & Equipment create: WANTED allows 0 and 2 images (in order), SALE rejects 0 images', async () => {
      const carPayloads: Array<Record<string, unknown>> = [];
      const carCreate = jest.fn().mockImplementation(async (data: Record<string, unknown>) => {
        carPayloads.push(data);
        return { id: 'car-1', ...data };
      });
      const carRepo = {
        create: carCreate,
      };
      const carPrisma: Record<string, unknown> = {
        listing: { findFirst: jest.fn().mockResolvedValue(null) },
        brand: { findUnique: jest.fn().mockResolvedValue({ id: 'b1', name: 'Toyota' }) },
        carModel: { findUnique: jest.fn().mockResolvedValue({ id: 'm1', brandId: 'b1', name: 'Camry' }) },
        carTrim: { findUnique: jest.fn().mockResolvedValue(null) },
      };
      carPrisma.$transaction = jest.fn(async (cb: (tx: typeof carPrisma) => Promise<unknown>) => cb(carPrisma));
      const carSvc = new ListingsService(
        createMockPrisma<PrismaService>(carPrisma),
        createTypedMock<ConstructorParameters<typeof ListingsService>[1]>({
          del: jest.fn(),
          delPattern: jest.fn(),
        }),
        createTypedMock<ConstructorParameters<typeof ListingsService>[2]>({
          validateLocationPair: jest.fn(),
        }),
        createTypedMock<ConstructorParameters<typeof ListingsService>[3]>(carRepo),
        createTypedMock<ConstructorParameters<typeof ListingsService>[4]>({ emit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof ListingsService>[5]>({
          assertCanPublish: jest.fn().mockResolvedValue(undefined),
        }),
        createTypedMock<ConstructorParameters<typeof ListingsService>[6]>({
          assertWithinLimit: jest.fn().mockResolvedValue(undefined),
        }),
        mockStoredFiles(),
      );

      const baseCar = {
        title: 'مطلوب تويوتا كامري',
        description: 'مطلوب سيارة نظيفة جداً وممتازة',
        year: 2024,
        price: 8000,
        governorateId: 1,
        wilayaId: 1,
        brandId: 'b1',
        carModelId: 'm1',
      };
      await expect(
        carSvc.create(partialDto<CreateListingDto>({ ...baseCar, dealType: 'WANTED', images: [] }), 'u1'),
      ).resolves.toBeDefined();
      expect(carPayloads[0].images).toBeUndefined();

      await expect(
        carSvc.create(
          partialDto<CreateListingDto>({
            ...baseCar,
            dealType: 'WANTED',
            images: ['/uploads/c1.jpg', '/uploads/c2.jpg'],
          }),
          'u1',
        ),
      ).resolves.toBeDefined();
      expect(carPayloads[1].images).toEqual({
        create: [
          { url: '/uploads/c1.jpg', order: 0, isPrimary: true },
          { url: '/uploads/c2.jpg', order: 1, isPrimary: false },
        ],
      });

      try {
        await carSvc.create(partialDto<CreateListingDto>({ ...baseCar, dealType: 'SALE', images: [] }), 'u1');
        fail('Expected BadRequestException');
      } catch (err) {
        expectFieldErrors(err, [{ field: 'images', code: 'REQUIRED' }]);
      }

      const eqPayloads: Array<Record<string, unknown>> = [];
      const eqPrisma: Record<string, unknown> = {
        equipmentListing: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn(async (args: { data: Record<string, unknown> }) => {
            eqPayloads.push(args.data);
            return { id: 'eq-1', ...args.data };
          }),
        },
        outboxEvent: { create: jest.fn() },
      };
      eqPrisma.$transaction = jest.fn(async (cb: (tx: typeof eqPrisma) => Promise<unknown>) => cb(eqPrisma));

      const eqSvc = new EquipmentListingsService(
        createTypedMock<ConstructorParameters<typeof EquipmentListingsService>[0]>({
          validateLocationPair: jest.fn(),
        }),
        createMockPrisma<PrismaService>(eqPrisma),
        createTypedMock<ConstructorParameters<typeof EquipmentListingsService>[2]>({ emit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof EquipmentListingsService>[3]>({
          assertCanPublish: jest.fn().mockResolvedValue(undefined),
        }),
        createTypedMock<ConstructorParameters<typeof EquipmentListingsService>[4]>({
          assertWithinLimit: jest.fn().mockResolvedValue(undefined),
        }),
        createTypedMock<ConstructorParameters<typeof EquipmentListingsService>[5]>({
          recordView: jest.fn(),
        }),
        mockStoredFiles(),
      );

      const baseEq = {
        title: 'حفار كاتربيلر مطلوب',
        description: 'مطلوب حفار بحالة ممتازة للعمل',
        equipmentType: 'EXCAVATOR' as const,
        make: 'Caterpillar',
        model: '320',
        year: 2022,
        condition: 'USED' as const,
        price: 15000,
        governorateId: 1,
        wilayaId: 1,
      };
      await expect(
        eqSvc.create(partialDto<CreateEquipmentListingDto>({ ...baseEq, dealType: 'WANTED', images: [] }), 'u1'),
      ).resolves.toBeDefined();
      expect(eqPayloads[0].images).toBeUndefined();

      await expect(
        eqSvc.create(
          partialDto<CreateEquipmentListingDto>({
            ...baseEq,
            dealType: 'WANTED',
            images: ['/uploads/e1.jpg', '/uploads/e2.jpg'],
          }),
          'u1',
        ),
      ).resolves.toBeDefined();
      expect(eqPayloads[1].images).toEqual({
        create: [
          { url: '/uploads/e1.jpg', order: 0, isPrimary: true },
          { url: '/uploads/e2.jpg', order: 1, isPrimary: false },
        ],
      });

      try {
        await eqSvc.create(
          partialDto<CreateEquipmentListingDto>({ ...baseEq, dealType: 'SALE', images: [] }),
          'u1',
        );
        fail('Expected BadRequestException');
      } catch (err) {
        expectFieldErrors(err, [{ field: 'images', code: 'REQUIRED' }]);
      }
    });
  });

  describe('N1: Last-image delete on ACTIVE WANTED vs ACTIVE SALE', () => {
    it('allows deleting last image on ACTIVE WANTED and rejects ACTIVE SALE across cars, equipment, parts', async () => {
      const makeMgr = (dealType: 'WANTED' | 'SALE') => {
        const prisma: Record<string, unknown> = {
          listingImage: {
            findUnique: jest.fn().mockResolvedValue({
              id: 'ci-1',
              listingId: 'c1',
              url: '/uploads/c.jpg',
              isPrimary: true,
              listing: { id: 'c1', sellerId: 'u1', status: 'ACTIVE', dealType },
            }),
            count: jest.fn().mockResolvedValue(1),
            delete: jest.fn().mockResolvedValue({}),
            findFirst: jest.fn().mockResolvedValue(null),
          },
          sparePartImage: {
            findUnique: jest.fn().mockResolvedValue({
              id: 'pi-1',
              sparePartId: 'p1',
              url: '/uploads/p.jpg',
              isPrimary: true,
              sparePart: { id: 'p1', sellerId: 'u1', deletedAt: null, status: 'ACTIVE', dealType },
            }),
            count: jest.fn().mockResolvedValue(1),
            delete: jest.fn().mockResolvedValue({}),
            findFirst: jest.fn().mockResolvedValue(null),
          },
          equipmentListingImage: {
            findUnique: jest.fn().mockResolvedValue({
              id: 'ei-1',
              equipmentListingId: 'e1',
              url: '/uploads/e.jpg',
              isPrimary: true,
              equipmentListing: { id: 'e1', userId: 'u1', deletedAt: null, status: 'ACTIVE', dealType },
            }),
            count: jest.fn().mockResolvedValue(1),
            delete: jest.fn().mockResolvedValue({}),
            findFirst: jest.fn().mockResolvedValue(null),
          },
          outboxEvent: { create: jest.fn() },
          $executeRaw: jest.fn().mockResolvedValue(1),
        };
        prisma.$transaction = jest.fn(async (cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma));
        const mgr = new UploadImageManagerService(
          createMockPrisma<PrismaService>(prisma),
          mockStoredFiles(),
          createTypedMock<ConstructorParameters<typeof UploadImageManagerService>[2]>({
            del: jest.fn(),
            delPattern: jest.fn(),
          }),
        );
        return mgr;
      };

      const wantedMgr = makeMgr('WANTED');
      await expect(wantedMgr.removeImageFromListing('ci-1', 'u1')).resolves.toEqual({
        message: 'تم حذف الصورة بنجاح',
      });
      await expect(wantedMgr.removeImageFromPart('pi-1', 'u1')).resolves.toEqual({
        message: 'تم حذف الصورة بنجاح',
      });
      await expect(wantedMgr.removeImageFromEquipment('ei-1', 'u1')).resolves.toEqual({
        message: 'تم حذف الصورة بنجاح',
      });

      const saleMgr = makeMgr('SALE');
      for (const call of [
        () => saleMgr.removeImageFromListing('ci-1', 'u1'),
        () => saleMgr.removeImageFromPart('pi-1', 'u1'),
        () => saleMgr.removeImageFromEquipment('ei-1', 'u1'),
      ]) {
        try {
          await call();
          fail('Expected BadRequestException');
        } catch (err) {
          expectFieldErrors(err, [{ field: 'images', code: 'REQUIRED' }]);
        }
      }
    });
  });

  describe('N2: PATCH dealType WANTED -> SALE on ACTIVE listing with 0 images', () => {
    it('rejects ACTIVE WANTED with 0 images moving to SALE with 400 images REQUIRED across cars, equipment, parts', async () => {
      const carRepo = {
        findById: jest.fn().mockResolvedValue({
          id: 'c1',
          sellerId: 'u1',
          status: 'ACTIVE',
          dealType: 'WANTED',
          price: 8000,
          dailyPrice: null,
          monthlyPrice: null,
          isPriceNegotiable: false,
          condition: 'USED',
          fuelType: 'PETROL',
          bodyType: 'SEDAN',
          driveType: 'FWD',
          transmission: 'AUTOMATIC',
          exteriorColor: 'أبيض',
          mileage: 10000,
          governorateId: 1,
          wilayaId: 1,
          version: 1,
        }),
        update: jest.fn(),
      };
      const carPrisma: Record<string, unknown> = {
        listing: {
          findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', dealType: 'WANTED' }),
        },
        listingImage: { count: jest.fn().mockResolvedValue(0) },
        $executeRaw: jest.fn().mockResolvedValue(1),
      };
      carPrisma.$transaction = jest.fn(async (cb: (tx: typeof carPrisma) => Promise<unknown>) => cb(carPrisma));
      const carSvc = new ListingsService(
        createMockPrisma<PrismaService>(carPrisma),
        createTypedMock<ConstructorParameters<typeof ListingsService>[1]>({ del: jest.fn(), delPattern: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof ListingsService>[2]>({ validateLocationPair: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof ListingsService>[3]>(carRepo),
        createTypedMock<ConstructorParameters<typeof ListingsService>[4]>({ emit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof ListingsService>[5]>({ assertCanPublish: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof ListingsService>[6]>({ assertWithinLimit: jest.fn() }),
        mockStoredFiles(),
      );
      try {
        await carSvc.update('c1', { dealType: 'SALE', version: 1 }, 'u1');
        fail('Expected BadRequestException');
      } catch (err) {
        expectFieldErrors(err, [{ field: 'images', code: 'REQUIRED' }]);
      }
      expect(carRepo.update).not.toHaveBeenCalled();

      const eqUpdate = jest.fn();
      const eqPrisma: Record<string, unknown> = {
        equipmentListing: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'e1',
            userId: 'u1',
            status: 'ACTIVE',
            dealType: 'WANTED',
            make: 'CAT',
            model: '320',
            year: 2022,
            condition: 'USED',
            price: 15000,
            governorateId: 1,
            wilayaId: 1,
            version: 1,
          }),
          update: eqUpdate,
        },
        equipmentListingImage: { count: jest.fn().mockResolvedValue(0) },
        $executeRaw: jest.fn().mockResolvedValue(1),
      };
      eqPrisma.$transaction = jest.fn(async (cb: (tx: typeof eqPrisma) => Promise<unknown>) => cb(eqPrisma));
      const eqSvc = new EquipmentListingsService(
        createTypedMock<ConstructorParameters<typeof EquipmentListingsService>[0]>({ validateLocationPair: jest.fn() }),
        createMockPrisma<PrismaService>(eqPrisma),
        createTypedMock<ConstructorParameters<typeof EquipmentListingsService>[2]>({ emit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof EquipmentListingsService>[3]>({ assertCanPublish: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof EquipmentListingsService>[4]>({ assertWithinLimit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof EquipmentListingsService>[5]>({ recordView: jest.fn() }),
        mockStoredFiles(),
      );
      try {
        await eqSvc.update('e1', 'u1', { dealType: 'SALE', version: 1 });
        fail('Expected BadRequestException');
      } catch (err) {
        expectFieldErrors(err, [{ field: 'images', code: 'REQUIRED' }]);
      }
      expect(eqUpdate).not.toHaveBeenCalled();

      const partUpdate = jest.fn();
      const partPrisma: Record<string, unknown> = {
        sparePart: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'p1',
            sellerId: 'u1',
            status: 'ACTIVE',
            dealType: 'WANTED',
            deletedAt: null,
            governorateId: 1,
            wilayaId: 1,
            yearFrom: null,
            yearTo: null,
            version: 1,
          }),
          update: partUpdate,
        },
        sparePartImage: { count: jest.fn().mockResolvedValue(0) },
        $executeRaw: jest.fn().mockResolvedValue(1),
      };
      partPrisma.$transaction = jest.fn(async (cb: (tx: typeof partPrisma) => Promise<unknown>) => cb(partPrisma));
      const partSvc = new PartsService(
        createTypedMock<ConstructorParameters<typeof PartsService>[0]>({ validateLocationPair: jest.fn() }),
        createMockPrisma<PrismaService>(partPrisma),
        createTypedMock<ConstructorParameters<typeof PartsService>[2]>({ emit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof PartsService>[3]>({ assertCanPublish: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof PartsService>[4]>({ assertWithinLimit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof PartsService>[5]>({ normalize: jest.fn() }),
        mockStoredFiles(),
        createTypedMock<NonNullable<ConstructorParameters<typeof PartsService>[7]>>({ delPattern: jest.fn() }),
      );
      try {
        await partSvc.update('p1', 'u1', { dealType: 'SALE', version: 1 });
        fail('Expected BadRequestException');
      } catch (err) {
        expectFieldErrors(err, [{ field: 'images', code: 'REQUIRED' }]);
      }
      expect(partUpdate).not.toHaveBeenCalled();
    });

    it('O2: lock -> locked read -> count -> write order and catches ARCHIVED->ACTIVE race on cars, equipment, parts', async () => {
      // Cars: pre-lock read says ARCHIVED, locked read sees ACTIVE -> still counts and rejects 0 images
      const carOrder: string[] = [];
      const carRepo = {
        findById: jest.fn().mockResolvedValue({
          id: 'c1',
          sellerId: 'u1',
          status: 'ARCHIVED',
          dealType: 'WANTED',
          price: 8000,
          dailyPrice: null,
          monthlyPrice: null,
          isPriceNegotiable: false,
          condition: 'USED',
          fuelType: 'PETROL',
          bodyType: 'SEDAN',
          driveType: 'FWD',
          transmission: 'AUTOMATIC',
          exteriorColor: 'أبيض',
          mileage: 10000,
          governorateId: 1,
          wilayaId: 1,
          version: 1,
        }),
        update: jest.fn().mockImplementation(async () => {
          carOrder.push('write');
          return { id: 'c1' };
        }),
      };
      const carPrisma: Record<string, unknown> = {
        listing: {
          findUnique: jest.fn(async () => {
            carOrder.push('lockedRead');
            return { status: 'ACTIVE', dealType: 'WANTED' };
          }),
        },
        listingImage: {
          count: jest.fn(async () => {
            carOrder.push('count');
            return 0;
          }),
        },
        $executeRaw: jest.fn(async () => {
          carOrder.push('lock');
          return 1;
        }),
      };
      carPrisma.$transaction = jest.fn(async (cb: (tx: typeof carPrisma) => Promise<unknown>) => cb(carPrisma));
      const carSvc = new ListingsService(
        createMockPrisma<PrismaService>(carPrisma),
        createTypedMock<ConstructorParameters<typeof ListingsService>[1]>({ del: jest.fn(), delPattern: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof ListingsService>[2]>({ validateLocationPair: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof ListingsService>[3]>(carRepo),
        createTypedMock<ConstructorParameters<typeof ListingsService>[4]>({ emit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof ListingsService>[5]>({ assertCanPublish: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof ListingsService>[6]>({ assertWithinLimit: jest.fn() }),
        mockStoredFiles(),
      );
      try {
        await carSvc.update('c1', { dealType: 'SALE', version: 1 }, 'u1');
        fail('Expected BadRequestException');
      } catch (err) {
        expectFieldErrors(err, [{ field: 'images', code: 'REQUIRED' }]);
      }
      expect(carOrder).toEqual(['lock', 'lockedRead', 'count']);
      expect(carRepo.update).not.toHaveBeenCalled();

      // Equipment: pre-lock ARCHIVED, locked ACTIVE with 1 image -> lock -> lockedRead -> count -> write
      const eqOrder: string[] = [];
      const eqPrisma: Record<string, unknown> = {
        equipmentListing: {
          findUnique: jest
            .fn()
            .mockResolvedValueOnce({
              id: 'e1',
              userId: 'u1',
              status: 'ARCHIVED',
              dealType: 'WANTED',
              make: 'CAT',
              model: '320',
              year: 2022,
              condition: 'USED',
              price: 15000,
              governorateId: 1,
              wilayaId: 1,
              version: 1,
            })
            .mockImplementationOnce(async () => {
              eqOrder.push('lockedRead');
              return { status: 'ACTIVE', dealType: 'WANTED' };
            }),
          update: jest.fn(async () => {
            eqOrder.push('write');
            return { id: 'e1', status: 'ACTIVE', dealType: 'SALE', version: 2 };
          }),
        },
        equipmentListingImage: {
          count: jest.fn(async () => {
            eqOrder.push('count');
            return 1;
          }),
        },
        outboxEvent: { create: jest.fn() },
        $executeRaw: jest.fn(async () => {
          eqOrder.push('lock');
          return 1;
        }),
      };
      eqPrisma.$transaction = jest.fn(async (cb: (tx: typeof eqPrisma) => Promise<unknown>) => cb(eqPrisma));
      const eqSvc = new EquipmentListingsService(
        createTypedMock<ConstructorParameters<typeof EquipmentListingsService>[0]>({ validateLocationPair: jest.fn() }),
        createMockPrisma<PrismaService>(eqPrisma),
        createTypedMock<ConstructorParameters<typeof EquipmentListingsService>[2]>({ emit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof EquipmentListingsService>[3]>({ assertCanPublish: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof EquipmentListingsService>[4]>({ assertWithinLimit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof EquipmentListingsService>[5]>({ recordView: jest.fn() }),
        mockStoredFiles(),
      );
      await expect(eqSvc.update('e1', 'u1', { dealType: 'SALE', version: 1 })).resolves.toBeDefined();
      expect(eqOrder).toEqual(['lock', 'lockedRead', 'count', 'write']);

      // Parts: pre-lock ARCHIVED, locked ACTIVE with 1 image -> lock -> lockedRead -> count -> write
      const partOrder: string[] = [];
      const partPrisma: Record<string, unknown> = {
        sparePart: {
          findUnique: jest
            .fn()
            .mockResolvedValueOnce({
              id: 'p1',
              sellerId: 'u1',
              status: 'ARCHIVED',
              dealType: 'WANTED',
              deletedAt: null,
              governorateId: 1,
              wilayaId: 1,
              yearFrom: null,
              yearTo: null,
              version: 1,
            })
            .mockImplementationOnce(async () => {
              partOrder.push('lockedRead');
              return { status: 'ACTIVE', dealType: 'WANTED' };
            }),
          update: jest.fn(async () => {
            partOrder.push('write');
            return { id: 'p1', status: 'ACTIVE', dealType: 'SALE', version: 2 };
          }),
        },
        sparePartImage: {
          count: jest.fn(async () => {
            partOrder.push('count');
            return 1;
          }),
        },
        outboxEvent: { create: jest.fn() },
        $executeRaw: jest.fn(async () => {
          partOrder.push('lock');
          return 1;
        }),
      };
      partPrisma.$transaction = jest.fn(async (cb: (tx: typeof partPrisma) => Promise<unknown>) => cb(partPrisma));
      const partSvc = new PartsService(
        createTypedMock<ConstructorParameters<typeof PartsService>[0]>({ validateLocationPair: jest.fn() }),
        createMockPrisma<PrismaService>(partPrisma),
        createTypedMock<ConstructorParameters<typeof PartsService>[2]>({ emit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof PartsService>[3]>({ assertCanPublish: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof PartsService>[4]>({ assertWithinLimit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof PartsService>[5]>({ normalize: jest.fn() }),
        mockStoredFiles(),
        createTypedMock<NonNullable<ConstructorParameters<typeof PartsService>[7]>>({ delPattern: jest.fn() }),
      );
      await expect(partSvc.update('p1', 'u1', { dealType: 'SALE', version: 1 })).resolves.toBeDefined();
      expect(partOrder).toEqual(['lock', 'lockedRead', 'count', 'write']);
    });
  });
});
