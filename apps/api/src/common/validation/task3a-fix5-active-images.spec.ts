import 'reflect-metadata';
import { ListingsService } from '../../listings/listings.service';
import { BusesService } from '../../buses/buses.service';
import { EquipmentListingsService } from '../../equipment/equipment-listings.service';
import { ServicesService } from '../../services/services.service';
import { PrismaService } from '../../prisma/prisma.service';
import { createMockPrisma, createTypedMock } from '../../../test/helpers/mock-factory';
import { expectFieldErrors } from '../../../test/helpers/expect-field-errors';
import { mockStoredFiles } from '../../../test/helpers/stored-files';

describe('TASK 3a FIX 5: Every transition to ACTIVE requires >= 1 image (except WANTED cars & equipment)', () => {
  describe('Cars (ListingsService.submit & restore)', () => {
    const setupCars = (status: 'DRAFT' | 'ARCHIVED', dealType: 'SALE' | 'WANTED', imageCount: number) => {
      const repo = {
        findById: jest.fn().mockResolvedValue({
          id: 'car-1',
          sellerId: 'u1',
          status,
          dealType,
          version: 1,
        }),
        writeOwnerStatus: jest.fn().mockResolvedValue({
          id: 'car-1',
          sellerId: 'u1',
          status: 'ACTIVE',
          version: 2,
          title: 'Camry',
        }),
      };
      const txPrisma = {
        listingImage: { count: jest.fn().mockResolvedValue(imageCount) },
        outboxEvent: { create: jest.fn() },
        $executeRaw: jest.fn().mockResolvedValue(1),
      };
      const prisma = {
        $transaction: jest.fn(async (cb: (tx: typeof txPrisma) => Promise<unknown>) => cb(txPrisma)),
      };
      const service = new ListingsService(
        createMockPrisma<PrismaService>(prisma),
        createTypedMock<ConstructorParameters<typeof ListingsService>[1]>({
          del: jest.fn(),
          delPattern: jest.fn(),
        }),
        createTypedMock<ConstructorParameters<typeof ListingsService>[2]>({
          validateLocationPair: jest.fn(),
        }),
        createTypedMock<ConstructorParameters<typeof ListingsService>[3]>(repo),
        createTypedMock<ConstructorParameters<typeof ListingsService>[4]>({ emit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof ListingsService>[5]>({
          assertCanPublish: jest.fn().mockResolvedValue(undefined),
        }),
        createTypedMock<ConstructorParameters<typeof ListingsService>[6]>({
          assertWithinLimit: jest.fn().mockResolvedValue(undefined),
        }),
        mockStoredFiles(),
      );
      return { service, repo, txPrisma };
    };

    it('rejects DRAFT->ACTIVE (submit) and ARCHIVED->ACTIVE (restore) with 0 images for SALE car', async () => {
      for (const [status, call] of [
        ['DRAFT', (s: ListingsService) => s.submitListing('car-1', 'u1', 1)],
        ['ARCHIVED', (s: ListingsService) => s.restoreListing('car-1', 'u1', 1)],
      ] as const) {
        const { service, repo } = setupCars(status, 'SALE', 0);
        try {
          await call(service);
          fail('Expected BadRequestException');
        } catch (err) {
          expectFieldErrors(err, [{ field: 'images', code: 'REQUIRED' }]);
        }
        expect(repo.writeOwnerStatus).not.toHaveBeenCalled();
      }
    });

    it('allows submit/restore with >= 1 image and allows WANTED car with 0 images', async () => {
      const withImg = setupCars('ARCHIVED', 'SALE', 1);
      await expect(withImg.service.restoreListing('car-1', 'u1', 1)).resolves.toBeDefined();
      expect(withImg.repo.writeOwnerStatus).toHaveBeenCalledWith(withImg.txPrisma, {
        id: 'car-1',
        from: 'ARCHIVED',
        to: 'ACTIVE',
        version: 1,
      });

      const wantedZero = setupCars('DRAFT', 'WANTED', 0);
      await expect(wantedZero.service.submitListing('car-1', 'u1', 1)).resolves.toBeDefined();
      expect(wantedZero.repo.writeOwnerStatus).toHaveBeenCalled();
    });
  });

  describe('Buses (BusesService.update status -> ACTIVE)', () => {
    const setupBuses = (imageCount: number) => {
      const busUpdate = jest.fn().mockResolvedValue({ id: 'bus-1', status: 'ACTIVE', version: 2 });
      const prisma: Record<string, unknown> = {
        busListing: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'bus-1',
            userId: 'u1',
            status: 'ARCHIVED',
            dealType: 'SALE',
            hasContract: false,
            price: 15000,
            condition: 'USED',
            mileage: 10000,
            version: 1,
            governorateId: 1,
            wilayaId: 1,
          }),
          update: busUpdate,
        },
        busListingImage: { count: jest.fn().mockResolvedValue(imageCount) },
        busListingStatusLog: { create: jest.fn() },
        outboxEvent: { create: jest.fn() },
        $executeRaw: jest.fn().mockResolvedValue(1),
      };
      prisma.$transaction = jest.fn(async (cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma));
      const service = new BusesService(
        createTypedMock<ConstructorParameters<typeof BusesService>[0]>({
          validateLocationPair: jest.fn(),
        }),
        createMockPrisma<PrismaService>(prisma),
        createTypedMock<ConstructorParameters<typeof BusesService>[2]>({
          del: jest.fn(),
          delPattern: jest.fn(),
        }),
        createTypedMock<ConstructorParameters<typeof BusesService>[3]>({ emit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof BusesService>[4]>({
          assertCanPublish: jest.fn().mockResolvedValue(undefined),
        }),
        createTypedMock<ConstructorParameters<typeof BusesService>[5]>({
          assertWithinLimit: jest.fn().mockResolvedValue(undefined),
        }),
        mockStoredFiles(),
      );
      return { service, busUpdate };
    };

    it('rejects ARCHIVED -> ACTIVE with 0 images (400 images REQUIRED) and leaves status unchanged', async () => {
      const { service, busUpdate } = setupBuses(0);
      try {
        await service.update('bus-1', 'u1', { version: 1, status: 'ACTIVE' });
        fail('Expected BadRequestException');
      } catch (err) {
        expectFieldErrors(err, [{ field: 'images', code: 'REQUIRED' }]);
      }
      expect(busUpdate).not.toHaveBeenCalled();
    });

    it('allows ARCHIVED -> ACTIVE when >= 1 image exists', async () => {
      const { service, busUpdate } = setupBuses(2);
      await expect(service.update('bus-1', 'u1', { version: 1, status: 'ACTIVE' })).resolves.toBeDefined();
      expect(busUpdate).toHaveBeenCalled();
    });
  });

  describe('Equipment (EquipmentListingsService.update status -> ACTIVE)', () => {
    const setupEquipment = (dealType: 'SALE' | 'WANTED', imageCount: number) => {
      const eqUpdate = jest.fn().mockResolvedValue({ id: 'eq-1', status: 'ACTIVE', version: 2 });
      const prisma: Record<string, unknown> = {
        equipmentListing: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'eq-1',
            userId: 'u1',
            status: 'ARCHIVED',
            dealType,
            price: dealType === 'SALE' ? 20000 : null,
            make: dealType === 'SALE' ? 'CAT' : null,
            model: dealType === 'SALE' ? '320' : null,
            year: dealType === 'SALE' ? 2022 : null,
            condition: dealType === 'SALE' ? 'USED' : null,
            version: 1,
            governorateId: 1,
            wilayaId: 1,
          }),
          update: eqUpdate,
        },
        equipmentListingImage: { count: jest.fn().mockResolvedValue(imageCount) },
        equipmentListingStatusLog: { create: jest.fn() },
        outboxEvent: { create: jest.fn() },
        $executeRaw: jest.fn().mockResolvedValue(1),
      };
      prisma.$transaction = jest.fn(async (cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma));
      const service = new EquipmentListingsService(
        createTypedMock<ConstructorParameters<typeof EquipmentListingsService>[0]>({
          validateLocationPair: jest.fn(),
        }),
        createMockPrisma<PrismaService>(prisma),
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
      return { service, eqUpdate };
    };

    it('rejects ARCHIVED -> ACTIVE with 0 images for SALE equipment, allows >= 1 image and WANTED with 0', async () => {
      const saleZero = setupEquipment('SALE', 0);
      try {
        await saleZero.service.update('eq-1', 'u1', { version: 1, status: 'ACTIVE' });
        fail('Expected BadRequestException');
      } catch (err) {
        expectFieldErrors(err, [{ field: 'images', code: 'REQUIRED' }]);
      }
      expect(saleZero.eqUpdate).not.toHaveBeenCalled();

      const saleOne = setupEquipment('SALE', 1);
      await expect(saleOne.service.update('eq-1', 'u1', { version: 1, status: 'ACTIVE' })).resolves.toBeDefined();
      expect(saleOne.eqUpdate).toHaveBeenCalled();

      const wantedZero = setupEquipment('WANTED', 0);
      await expect(wantedZero.service.update('eq-1', 'u1', { version: 1, status: 'ACTIVE' })).resolves.toBeDefined();
      expect(wantedZero.eqUpdate).toHaveBeenCalled();
    });
  });

  describe('Services (ServicesService archive / restore)', () => {
    const setupServices = (status: 'ACTIVE' | 'ARCHIVED', imageCount: number) => {
      const svcUpdate = jest.fn().mockResolvedValue({
        id: 'srv-1',
        userId: 'u1',
        title: 'Workshop',
        status: status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE',
      });
      const prisma: Record<string, unknown> = {
        carService: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'srv-1',
            userId: 'u1',
            title: 'Workshop',
            status,
            version: 3,
            deletedAt: null,
          }),
          update: svcUpdate,
        },
        carServiceImage: { count: jest.fn().mockResolvedValue(imageCount) },
        outboxEvent: { create: jest.fn() },
        $executeRaw: jest.fn().mockResolvedValue(1),
      };
      prisma.$transaction = jest.fn(async (cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma));
      const service = new ServicesService(
        createTypedMock<ConstructorParameters<typeof ServicesService>[0]>({ validateLocationPair: jest.fn() }),
        createMockPrisma<PrismaService>(prisma),
        createTypedMock<ConstructorParameters<typeof ServicesService>[2]>({
          del: jest.fn(),
          delPattern: jest.fn(),
        }),
        createTypedMock<ConstructorParameters<typeof ServicesService>[3]>({ emit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof ServicesService>[4]>({
          assertCanPublish: jest.fn().mockResolvedValue(undefined),
        }),
        createTypedMock<ConstructorParameters<typeof ServicesService>[5]>({
          assertWithinLimit: jest.fn().mockResolvedValue(undefined),
        }),
        mockStoredFiles(),
      );
      return { service, svcUpdate };
    };

    it('archives without images, restores with one, and refuses to restore with none', async () => {
      const active = setupServices('ACTIVE', 0);
      await expect(active.service.archive('srv-1', 'u1', 3)).resolves.toMatchObject({ status: 'ARCHIVED' });
      expect(active.svcUpdate).toHaveBeenCalledWith({
        where: { id: 'srv-1', version: 3, status: 'ACTIVE', deletedAt: null },
        data: { status: 'ARCHIVED', version: { increment: 1 } },
      });

      const archivedWithImg = setupServices('ARCHIVED', 1);
      await expect(archivedWithImg.service.restore('srv-1', 'u1', 3)).resolves.toMatchObject({ status: 'ACTIVE' });

      const archivedZero = setupServices('ARCHIVED', 0);
      try {
        await archivedZero.service.restore('srv-1', 'u1', 3);
        fail('Expected BadRequestException');
      } catch (err) {
        expectFieldErrors(err, [{ field: 'images', code: 'REQUIRED' }]);
      }
      expect(archivedZero.svcUpdate).not.toHaveBeenCalled();
    });

    it('acquires the row lock ($executeRaw FOR UPDATE) before counting images on restore', async () => {
      const callOrder: string[] = [];
      const svcUpdate = jest.fn(async () => {
        callOrder.push('update');
        return { id: 'srv-1', userId: 'u1', title: 'Workshop', status: 'ACTIVE' };
      });
      const prisma: Record<string, unknown> = {
        carService: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'srv-1',
            userId: 'u1',
            title: 'Workshop',
            status: 'ARCHIVED',
            version: 3,
            deletedAt: null,
          }),
          update: svcUpdate,
        },
        carServiceImage: {
          count: jest.fn(async () => {
            callOrder.push('count');
            return 1;
          }),
        },
        $executeRaw: jest.fn(async () => {
          callOrder.push('lock');
          return 1;
        }),
        outboxEvent: { create: jest.fn() },
      };
      prisma.$transaction = jest.fn(async (cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma));
      const service = new ServicesService(
        createTypedMock<ConstructorParameters<typeof ServicesService>[0]>({ validateLocationPair: jest.fn() }),
        createMockPrisma<PrismaService>(prisma),
        createTypedMock<ConstructorParameters<typeof ServicesService>[2]>({
          del: jest.fn(),
          delPattern: jest.fn(),
        }),
        createTypedMock<ConstructorParameters<typeof ServicesService>[3]>({ emit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof ServicesService>[4]>({
          assertCanPublish: jest.fn().mockResolvedValue(undefined),
        }),
        createTypedMock<ConstructorParameters<typeof ServicesService>[5]>({
          assertWithinLimit: jest.fn().mockResolvedValue(undefined),
        }),
        mockStoredFiles(),
      );

      await service.restore('srv-1', 'u1', 3);
      expect(callOrder).toEqual(['lock', 'count', 'update']);
    });

    it('acquires the row lock inside update(), writes related images before the single update, and returns the fresh row', async () => {
      const callOrder: string[] = [];
      const existingRow = {
        id: 'srv-1',
        userId: 'u1',
        title: 'Workshop',
        status: 'ACTIVE',
        version: 1,
        deletedAt: null,
        hiddenByOwnerStatus: false,
        priceFrom: 10,
        priceTo: 20,
        serviceType: 'MAINTENANCE',
        specializations: ['GENERAL_MAINTENANCE'],
        governorateId: null,
        wilayaId: null,
      };
      const updatedWithNewImages = {
        ...existingRow,
        title: 'Updated',
        version: 2,
        images: [{ url: '/uploads/new-first.jpg' }],
        _count: { images: 2 },
      };
      const txPrisma: Record<string, unknown> = {
        carService: {
          findUnique: jest.fn(async () => {
            callOrder.push('txFindUnique');
            return existingRow;
          }),
          update: jest.fn(async () => {
            callOrder.push('txUpdate');
            return updatedWithNewImages;
          }),
        },
        carServiceImage: {
          findMany: jest.fn().mockResolvedValue([]),
          deleteMany: jest.fn(async () => {
            callOrder.push('txDeleteImages');
            return { count: 1 };
          }),
          createMany: jest.fn(async () => {
            callOrder.push('txCreateImages');
            return { count: 2 };
          }),
        },
        $executeRaw: jest.fn(async () => {
          callOrder.push('lock');
          return 1;
        }),
        outboxEvent: {
          create: jest.fn(async () => {
            callOrder.push('outbox');
            return {};
          }),
        },
      };
      const prisma: Record<string, unknown> = {
        carService: {
          findUnique: jest.fn().mockResolvedValue(existingRow),
        },
        $transaction: jest.fn(async (cb: (tx: typeof txPrisma) => Promise<unknown>) => cb(txPrisma)),
      };
      const service = new ServicesService(
        createTypedMock<ConstructorParameters<typeof ServicesService>[0]>({ validateLocationPair: jest.fn() }),
        createMockPrisma<PrismaService>(prisma),
        createTypedMock<ConstructorParameters<typeof ServicesService>[2]>({
          del: jest.fn(),
          delPattern: jest.fn(),
        }),
        createTypedMock<ConstructorParameters<typeof ServicesService>[3]>({ emit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof ServicesService>[4]>({
          assertCanPublish: jest.fn().mockResolvedValue(undefined),
        }),
        createTypedMock<ConstructorParameters<typeof ServicesService>[5]>({
          assertWithinLimit: jest.fn().mockResolvedValue(undefined),
        }),
        mockStoredFiles(),
      );

      const result = await service.update('srv-1', 'u1', {
        title: 'Updated',
        images: ['/uploads/new-first.jpg', '/uploads/new-second.jpg'],
      });
      expect(callOrder).toEqual([
        'lock',
        'txFindUnique',
        'txDeleteImages',
        'txCreateImages',
        'txUpdate',
        'outbox',
      ]);
      expect(result.images).toEqual([{ url: '/uploads/new-first.jpg' }]);
      expect(result._count).toEqual({ images: 2 });
    });
  });
});
