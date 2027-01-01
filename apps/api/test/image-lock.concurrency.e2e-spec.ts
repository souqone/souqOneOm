import { execSync } from 'child_process';
import * as path from 'path';
import { ConflictException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';
import { BusesService } from '../src/buses/buses.service';
import { ServicesService } from '../src/services/services.service';
import { PartsService } from '../src/parts/parts.service';
import { EquipmentListingsService } from '../src/equipment/equipment-listings.service';
import { ListingsService } from '../src/listings/listings.service';
import { ListingsRepository } from '../src/listings/listings.repository';
import { UploadImageManagerService } from '../src/uploads/upload-image-manager.service';
import { PartMakesNormalizer } from '../src/parts/part-makes.normalizer';
import { EquipmentViewCounterService } from '../src/equipment/equipment-view-counter.service';
import { ActiveListingsLimitService } from '../src/common/services/active-listings-limit.service';
import { SellerContactGate } from '../src/common/services/seller-contact-gate.service';
import { GeoService } from '../src/locations/geo.service';
import { RedisService } from '../src/redis/redis.service';
import { UploadFileStorageService } from '../src/uploads/upload-file-storage.service';
import { createTypedMock } from './helpers/mock-factory';
import { expectFieldErrors } from './helpers/expect-field-errors';
import { mockStoredFiles } from './helpers/stored-files';

function getLocalDbUrls() {
  const rawUrl = process.env.DATABASE_URL;
  if (!rawUrl) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
    return null;
  }

  const testDbName = 'concurrency_image_lock_test_db';
  const baseUrlObj = new URL(parsed.toString());
  baseUrlObj.pathname = '/postgres';

  const testDbUrlObj = new URL(parsed.toString());
  testDbUrlObj.pathname = `/${testDbName}`;

  return {
    testDbName,
    baseUrl: baseUrlObj.toString(),
    testDbUrl: testDbUrlObj.toString(),
  };
}

const dbConfig = getLocalDbUrls();
const describeOrSkip = dbConfig ? describe : describe.skip;

describeOrSkip('Image Row-Lock Concurrency (Real PostgreSQL on localhost)', () => {
  const { testDbName, baseUrl, testDbUrl } = dbConfig ?? {
    testDbName: 'concurrency_image_lock_test_db',
    baseUrl: '',
    testDbUrl: '',
  };

  let prisma: PrismaService;
  let busesService: BusesService;
  let servicesService: ServicesService;
  let partsService: PartsService;
  let equipmentService: EquipmentListingsService;
  let listingsService: ListingsService;
  let uploadImageManager: UploadImageManagerService;
  const originalDbUrl = process.env.DATABASE_URL;
  const userId = 'img-lock-user-1';
  let governorateId: number;
  let wilayaId: number;

  beforeAll(async () => {
    const bootstrap = new PrismaClient({ datasources: { db: { url: baseUrl } } });
    await bootstrap.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE);`);
    await bootstrap.$executeRawUnsafe(`CREATE DATABASE "${testDbName}";`);
    await bootstrap.$disconnect();

    execSync('npx prisma db push --skip-generate --accept-data-loss', {
      cwd: path.resolve(__dirname, '..'),
      env: { ...process.env, DATABASE_URL: testDbUrl },
      stdio: 'pipe',
    });

    process.env.DATABASE_URL = testDbUrl;
    prisma = new PrismaService();
    await prisma.$connect();

    const geoMock = createTypedMock<GeoService>({
      validateLocationPair: jest.fn().mockResolvedValue(undefined),
    });
    const redisMock = createTypedMock<RedisService>({
      del: jest.fn().mockResolvedValue(undefined),
      delPattern: jest.fn().mockResolvedValue(undefined),
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
      setNX: jest.fn().mockResolvedValue(true),
    });
    const emitterMock = createTypedMock<EventEmitter2>({ emit: jest.fn() });
    const gateMock = createTypedMock<SellerContactGate>({
      assertCanPublish: jest.fn().mockResolvedValue(undefined),
    });
    const limitMock = new ActiveListingsLimitService();
    const storageMock = createTypedMock<UploadFileStorageService>({
      deleteFile: jest.fn().mockResolvedValue(undefined),
    });

    busesService = new BusesService(
      geoMock,
      prisma,
      redisMock,
      emitterMock,
      gateMock,
      limitMock,
      mockStoredFiles(),
    );
    servicesService = new ServicesService(
      geoMock,
      prisma,
      redisMock,
      emitterMock,
      gateMock,
      limitMock,
      mockStoredFiles(),
    );
    const normalizerMock = createTypedMock<PartMakesNormalizer>({
      normalize: jest.fn().mockImplementation(async (makes: string[]) => makes),
    });
    const viewCounterMock = createTypedMock<EquipmentViewCounterService>({
      recordView: jest.fn().mockResolvedValue(undefined),
    });
    partsService = new PartsService(
      geoMock,
      prisma,
      emitterMock,
      gateMock,
      limitMock,
      normalizerMock,
      mockStoredFiles(),
      redisMock,
    );
    equipmentService = new EquipmentListingsService(
      geoMock,
      prisma,
      emitterMock,
      gateMock,
      limitMock,
      viewCounterMock,
      mockStoredFiles(),
    );
    const listingsRepo = new ListingsRepository(prisma);
    listingsService = new ListingsService(
      prisma,
      redisMock,
      geoMock,
      listingsRepo,
      emitterMock,
      gateMock,
      limitMock,
      mockStoredFiles(),
    );
    uploadImageManager = new UploadImageManagerService(prisma, mockStoredFiles(), redisMock);

    await prisma.user.create({
      data: {
        id: userId,
        username: 'img-lock-user-1',
        email: 'img-lock@example.com',
        phoneE164: '+96891239991',
        passwordHash: 'hash',
        displayName: 'Lock Tester',
        isVerified: true,
      },
    });
    const gov = await prisma.governorate.create({
      data: { nameAr: 'مسقط', nameEn: 'Muscat' },
    });
    governorateId = gov.id;
    const wilaya = await prisma.wilaya.create({
      data: { nameAr: 'السيب', nameEn: 'Seeb', governorateId },
    });
    wilayaId = wilaya.id;
  }, 60000);

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
    process.env.DATABASE_URL = originalDbUrl;
    const bootstrap = new PrismaClient({ datasources: { db: { url: baseUrl } } });
    await bootstrap.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE);`);
    await bootstrap.$disconnect();
  });

  it('Buses: two concurrent deletes of last 2 images of an ACTIVE bus -> 1 succeeds, 1 gets 400 images REQUIRED, 1 image remains', async () => {
    const bus = await prisma.busListing.create({
      data: {
        title: 'Concurrent Bus Test',
        slug: `concurrent-bus-${Date.now()}`,
        description: 'Testing concurrent delete lock',
        dealType: 'SALE',
        busType: 'COASTER',
        make: 'Toyota',
        model: 'Coaster',
        year: 2024,
        capacity: 30,
        mileage: 1000,
        price: 15000,
        condition: 'USED',
        status: 'ACTIVE',
        governorateId,
        wilayaId,
        userId,
        images: {
          create: [
            { url: '/uploads/b-1.jpg', order: 0, isPrimary: true },
            { url: '/uploads/b-2.jpg', order: 1, isPrimary: false },
          ],
        },
      },
      include: { images: true },
    });

    const results = await Promise.allSettled([
      busesService.removeImage(bus.images[0].id, userId),
      busesService.removeImage(bus.images[1].id, userId),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expectFieldErrors(rejected[0].reason, [{ field: 'images', code: 'REQUIRED' }]);

    const remaining = await prisma.busListingImage.count({ where: { busListingId: bus.id } });
    expect(remaining).toBe(1);
  });

  it('Buses: concurrent delete and ARCHIVED->ACTIVE transition on 1-image bus never leaves ACTIVE with 0 images', async () => {
    const bus = await prisma.busListing.create({
      data: {
        title: 'Concurrent Bus Restore Test',
        slug: `concurrent-bus-restore-${Date.now()}`,
        description: 'Testing concurrent delete vs restore',
        dealType: 'SALE',
        busType: 'COASTER',
        make: 'Toyota',
        model: 'Coaster',
        year: 2024,
        capacity: 30,
        mileage: 1000,
        price: 15000,
        condition: 'USED',
        status: 'ARCHIVED',
        governorateId,
        wilayaId,
        userId,
        images: {
          create: [{ url: '/uploads/b-only.jpg', order: 0, isPrimary: true }],
        },
      },
      include: { images: true },
    });

    await Promise.allSettled([
      busesService.removeImage(bus.images[0].id, userId),
      busesService.update(bus.id, userId, { version: bus.version, status: 'ACTIVE' }),
    ]);

    const finalBus = await prisma.busListing.findUnique({
      where: { id: bus.id },
      include: { images: true },
    });
    expect(finalBus).toBeDefined();
    if (finalBus?.status === 'ACTIVE') {
      expect(finalBus.images.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('UploadImageManager (Services): two concurrent deletes of last 2 images of an ACTIVE service -> 1 succeeds, 1 gets 400 images REQUIRED, 1 image remains', async () => {
    const svc = await prisma.carService.create({
      data: {
        title: 'Concurrent Service Test',
        slug: `concurrent-svc-${Date.now()}`,
        description: 'Testing concurrent delete lock on service',
        serviceType: 'MAINTENANCE',
        providerType: 'WORKSHOP',
        providerName: 'Al Noor',
        priceFrom: 15,
        status: 'ACTIVE',
        governorateId,
        wilayaId,
        userId,
        images: {
          create: [
            { url: '/uploads/s-1.jpg', order: 0, isPrimary: true },
            { url: '/uploads/s-2.jpg', order: 1, isPrimary: false },
          ],
        },
      },
      include: { images: true },
    });

    const results = await Promise.allSettled([
      uploadImageManager.removeImageFromService(svc.images[0].id, userId),
      uploadImageManager.removeImageFromService(svc.images[1].id, userId),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expectFieldErrors(rejected[0].reason, [{ field: 'images', code: 'REQUIRED' }]);

    const remaining = await prisma.carServiceImage.count({ where: { carServiceId: svc.id } });
    expect(remaining).toBe(1);
  });

  it('UploadImageManager + Services: concurrent delete and ARCHIVED->ACTIVE restore on 1-image service never leaves ACTIVE with 0 images', async () => {
    const svc = await prisma.carService.create({
      data: {
        title: 'Concurrent Service Restore Test',
        slug: `concurrent-svc-toggle-${Date.now()}`,
        description: 'Testing concurrent delete vs restore',
        serviceType: 'MAINTENANCE',
        providerType: 'WORKSHOP',
        providerName: 'Al Noor',
        priceFrom: 15,
        status: 'ARCHIVED',
        governorateId,
        wilayaId,
        userId,
        images: {
          create: [{ url: '/uploads/s-only.jpg', order: 0, isPrimary: true }],
        },
      },
      include: { images: true },
    });

    await Promise.allSettled([
      uploadImageManager.removeImageFromService(svc.images[0].id, userId),
      servicesService.restore(svc.id, userId, svc.version),
    ]);

    const finalSvc = await prisma.carService.findUnique({
      where: { id: svc.id },
      include: { images: true },
    });
    expect(finalSvc).toBeDefined();
    if (finalSvc?.status === 'ACTIVE') {
      expect(finalSvc.images.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('Services.update: PATCH { title, images: [] } on ACTIVE service throws 400 images REQUIRED and leaves title, version and image unchanged', async () => {
    const svc = await prisma.carService.create({
      data: {
        title: 'Original Active Title',
        slug: `svc-patch-rollback-${Date.now()}`,
        description: 'Testing atomic rollback on empty images',
        serviceType: 'MAINTENANCE',
        providerType: 'WORKSHOP',
        providerName: 'Al Noor',
        priceFrom: 15,
        status: 'ACTIVE',
        governorateId,
        wilayaId,
        userId,
        images: {
          create: [{ url: '/uploads/s-keep.jpg', order: 0, isPrimary: true }],
        },
      },
      include: { images: true },
    });

    let caught: unknown;
    try {
      await servicesService.update(svc.id, userId, {
        title: 'Should Not Be Saved',
        images: [],
      });
    } catch (err) {
      caught = err;
    }

    expectFieldErrors(caught, [{ field: 'images', code: 'REQUIRED' }]);

    const after = await prisma.carService.findUnique({
      where: { id: svc.id },
      include: { images: { orderBy: { order: 'asc' } } },
    });
    expect(after?.title).toBe('Original Active Title');
    expect(after?.version).toBe(svc.version);
    expect(after?.images).toHaveLength(1);
    expect(after?.images[0].url).toBe('/uploads/s-keep.jpg');
  });

  it('Services.update: PATCH { title, images: [2 urls] } on ACTIVE service updates title & images, increments version once, and writes 1 outbox row', async () => {
    const svc = await prisma.carService.create({
      data: {
        title: 'Before Atomic Update',
        slug: `svc-patch-atomic-${Date.now()}`,
        description: 'Testing single-transaction update',
        serviceType: 'MAINTENANCE',
        providerType: 'WORKSHOP',
        providerName: 'Al Noor',
        priceFrom: 20,
        status: 'ACTIVE',
        governorateId,
        wilayaId,
        userId,
        images: {
          create: [{ url: '/uploads/old.jpg', order: 0, isPrimary: true }],
        },
      },
    });
    const outboxBefore = await prisma.outboxEvent.count({
      where: { entityType: 'CAR_SERVICE', entityId: svc.id },
    });

    const updated = await servicesService.update(svc.id, userId, {
      title: 'After Atomic Update',
      images: ['/uploads/new-1.jpg', '/uploads/new-2.jpg'],
    });

    expect(updated.title).toBe('After Atomic Update');
    expect(updated._count).toEqual({ images: 2 });
    expect(updated.images).toHaveLength(1);
    expect(updated.images[0].url).toBe('/uploads/new-1.jpg');
    const after = await prisma.carService.findUnique({
      where: { id: svc.id },
      include: { images: { orderBy: { order: 'asc' } } },
    });
    expect(after?.title).toBe('After Atomic Update');
    expect(after?.version).toBe(svc.version + 1);
    expect(after?.images.map((i) => i.url)).toEqual([
      '/uploads/new-1.jpg',
      '/uploads/new-2.jpg',
    ]);

    const outboxAfter = await prisma.outboxEvent.findMany({
      where: { entityType: 'CAR_SERVICE', entityId: svc.id },
    });
    expect(outboxAfter).toHaveLength(outboxBefore + 1);
    expect(outboxAfter[outboxAfter.length - 1].action).toBe('UPSERT');
  });

  it('Services.update: stale version + images throws 409 ConflictException and leaves title, version and images unchanged', async () => {
    const svc = await prisma.carService.create({
      data: {
        title: 'Before Stale Version',
        slug: `svc-patch-stale-${Date.now()}`,
        description: 'Testing stale version rollback with images',
        serviceType: 'MAINTENANCE',
        providerType: 'WORKSHOP',
        providerName: 'Al Noor',
        priceFrom: 20,
        status: 'ACTIVE',
        governorateId,
        wilayaId,
        userId,
        images: {
          create: [{ url: '/uploads/keep-me.jpg', order: 0, isPrimary: true }],
        },
      },
      include: { images: true },
    });

    await expect(
      servicesService.update(svc.id, userId, {
        title: 'Stale Should Not Persist',
        version: svc.version + 99,
        images: ['/uploads/replaced-1.jpg', '/uploads/replaced-2.jpg'],
      }),
    ).rejects.toThrow(ConflictException);

    const after = await prisma.carService.findUnique({
      where: { id: svc.id },
      include: { images: { orderBy: { order: 'asc' } } },
    });
    expect(after?.title).toBe('Before Stale Version');
    expect(after?.version).toBe(svc.version);
    expect(after?.images.map((i) => i.url)).toEqual(['/uploads/keep-me.jpg']);
  });

  it('Parts.update: ACTIVE WANTED with 0 images, PATCH dealType SALE -> 400 images REQUIRED and nothing changed', async () => {
    const part = await prisma.sparePart.create({
      data: {
        title: 'Wanted Part Zero Images',
        slug: `part-wanted-zero-${Date.now()}`,
        description: 'Testing N2 dealType WANTED -> SALE guard',
        partCategory: 'ENGINE',
        dealType: 'WANTED',
        condition: 'USED',
        isOriginal: true,
        price: 50,
        status: 'ACTIVE',
        governorateId,
        wilayaId,
        sellerId: userId,
      },
    });

    let caught: unknown;
    try {
      await partsService.update(part.id, userId, {
        dealType: 'SALE',
        version: part.version,
      });
    } catch (err) {
      caught = err;
    }
    expectFieldErrors(caught, [{ field: 'images', code: 'REQUIRED' }]);

    const after = await prisma.sparePart.findUnique({ where: { id: part.id } });
    expect(after?.dealType).toBe('WANTED');
    expect(after?.version).toBe(part.version);
  });

  it('Equipment.update: ACTIVE WANTED with 0 images, PATCH dealType SALE -> 400 images REQUIRED and nothing changed', async () => {
    const eq = await prisma.equipmentListing.create({
      data: {
        title: 'Wanted Equipment Zero Images',
        slug: `eq-wanted-zero-${Date.now()}`,
        description: 'Testing N2 dealType WANTED -> SALE guard',
        equipmentType: 'EXCAVATOR',
        dealType: 'WANTED',
        make: 'Caterpillar',
        model: '320',
        year: 2022,
        condition: 'USED',
        price: 15000,
        status: 'ACTIVE',
        governorateId,
        wilayaId,
        userId,
      },
    });

    let caught: unknown;
    try {
      await equipmentService.update(eq.id, userId, {
        dealType: 'SALE',
        version: eq.version,
      });
    } catch (err) {
      caught = err;
    }
    expectFieldErrors(caught, [{ field: 'images', code: 'REQUIRED' }]);

    const after = await prisma.equipmentListing.findUnique({ where: { id: eq.id } });
    expect(after?.dealType).toBe('WANTED');
    expect(after?.version).toBe(eq.version);
  });

  it('Cars: ARCHIVED WANTED with 0 images, concurrent PATCH dealType SALE and republish never ends ACTIVE SALE with 0 images', async () => {
    const brand = await prisma.brand.create({
      data: { name: `Toyota-${Date.now()}`, slug: `toyota-${Date.now()}` },
    });
    const carModel = await prisma.carModel.create({
      data: { name: 'Camry', slug: `camry-${Date.now()}`, brandId: brand.id },
    });
    const car = await prisma.listing.create({
      data: {
        title: 'Archived Wanted Car Zero Images',
        slug: `car-wanted-race-${Date.now()}`,
        description: 'Testing O2 concurrent dealType SALE vs restoreListing',
        dealType: 'WANTED',
        make: brand.name,
        model: carModel.name,
        year: 2023,
        price: 8000,
        condition: 'USED',
        fuelType: 'PETROL',
        bodyType: 'SEDAN',
        driveType: 'FWD',
        transmission: 'AUTOMATIC',
        exteriorColor: 'أبيض',
        mileage: 10000,
        status: 'ARCHIVED',
        governorateId,
        wilayaId,
        sellerId: userId,
        brandId: brand.id,
        carModelId: carModel.id,
      },
    });

    await Promise.allSettled([
      listingsService.update(car.id, { dealType: 'SALE', version: car.version }, userId),
      listingsService.restoreListing(car.id, userId, car.version),
    ]);

    const finalCar = await prisma.listing.findUnique({
      where: { id: car.id },
      include: { images: true },
    });
    expect(finalCar).toBeDefined();
    if (finalCar?.status === 'ACTIVE' && finalCar.dealType === 'SALE') {
      expect(finalCar.images.length).toBeGreaterThanOrEqual(1);
    }
  });
});
