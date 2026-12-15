import * as path from 'path';
import { execFileSync } from 'child_process';
import { PrismaClient } from '@prisma/client';

const API_ROOT = path.resolve(__dirname, '../..');
const MIGRATION_FILE = path.join(
  'prisma',
  'migrations',
  '20261215203000_cleanup_filter_contract_values',
  'migration.sql',
);

describe('Chain Test — Data Cleanup Migration (prisma db execute)', () => {
  const prisma = new PrismaClient();
  let userId: string | null = null;
  let convertibleListingId: string | null = null;
  let pickupListingId: string | null = null;
  let serviceId: string | null = null;

  beforeAll(async () => {
    const dbUrl = process.env.DATABASE_URL ?? '';
    if (!dbUrl || (!dbUrl.includes('localhost') && !dbUrl.includes('127.0.0.1'))) {
      throw new Error('Refusing to run migration test against a non-local DATABASE_URL');
    }
    await prisma.$connect();
  });

  afterAll(async () => {
    try {
      if (convertibleListingId || pickupListingId) {
        await prisma.listing.deleteMany({
          where: {
            id: { in: [convertibleListingId, pickupListingId].filter((x): x is string => Boolean(x)) },
          },
        });
      }
      if (serviceId) {
        await prisma.carService.deleteMany({ where: { id: serviceId } });
      }
      if (userId) {
        await prisma.user.deleteMany({ where: { id: userId } });
      }
    } finally {
      await prisma.$disconnect();
    }
  });

  it('cleans CONVERTIBLE -> NULL, PICKUP -> TRUCK, FREE -> NULL, and maps Arabic specializations to English keys while dropping unknown values', async () => {
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    let gov = await prisma.governorate.findFirst({ where: { nameEn: 'Muscat' } });
    if (!gov) {
      gov = await prisma.governorate.create({
        data: { nameAr: 'مسقط', nameEn: 'Muscat' },
      });
    }
    let wilaya = await prisma.wilaya.findFirst({
      where: { nameEn: 'Seeb', governorateId: gov.id },
    });
    if (!wilaya) {
      wilaya = await prisma.wilaya.create({
        data: { nameAr: 'السيب', nameEn: 'Seeb', governorateId: gov.id },
      });
    }

    const user = await prisma.user.create({
      data: {
        email: `mig_test_${suffix}@example.test`,
        username: `mig_user_${suffix}`,
        passwordHash: 'hashed-test-password-not-used',
        isVerified: true,
      },
    });
    userId = user.id;

    const convertibleListing = await prisma.listing.create({
      data: {
        title: `Migration Convertible ${suffix}`,
        slug: `mig-conv-${suffix}`,
        description: 'Migration test row with CONVERTIBLE and FREE',
        make: 'Toyota',
        model: 'Camry',
        year: 2022,
        price: 7500,
        mileage: 20000,
        fuelType: 'PETROL',
        transmission: 'AUTOMATIC',
        condition: 'USED',
        listingType: 'RENTAL',
        bodyType: 'CONVERTIBLE',
        cancellationPolicy: 'FREE',
        governorateId: gov.id,
        wilayaId: wilaya.id,
        sellerId: user.id,
      },
    });
    convertibleListingId = convertibleListing.id;

    const pickupListing = await prisma.listing.create({
      data: {
        title: `Migration Pickup ${suffix}`,
        slug: `mig-pickup-${suffix}`,
        description: 'Migration test row with PICKUP and FLEXIBLE',
        make: 'Toyota',
        model: 'Hilux',
        year: 2021,
        price: 9000,
        mileage: 40000,
        fuelType: 'PETROL',
        transmission: 'AUTOMATIC',
        condition: 'USED',
        listingType: 'SALE',
        bodyType: 'PICKUP',
        cancellationPolicy: 'FLEXIBLE',
        governorateId: gov.id,
        wilayaId: wilaya.id,
        sellerId: user.id,
      },
    });
    pickupListingId = pickupListing.id;

    const service = await prisma.carService.create({
      data: {
        title: `Migration Service ${suffix}`,
        slug: `mig-service-${suffix}`,
        description: 'Migration test row with legacy Arabic specializations and one unknown',
        serviceType: 'MAINTENANCE',
        providerType: 'WORKSHOP',
        providerName: 'Migration Garage',
        specializations: ['تغيير زيت وفلاتر', 'إصلاح تكييف', 'UNKNOWN_LEGACY_VALUE'],
        governorateId: gov.id,
        wilayaId: wilaya.id,
        userId: user.id,
      },
    });
    serviceId = service.id;

    execFileSync(
      'npx',
      ['prisma', 'db', 'execute', '--file', MIGRATION_FILE, '--schema', 'prisma/schema.prisma'],
      {
        cwd: API_ROOT,
        env: process.env,
        stdio: 'pipe',
        shell: process.platform === 'win32',
      },
    );

    const updatedConvertible = await prisma.listing.findUniqueOrThrow({
      where: { id: convertibleListing.id },
      select: { bodyType: true, cancellationPolicy: true },
    });
    expect(updatedConvertible.bodyType).toBeNull();
    expect(updatedConvertible.cancellationPolicy).toBeNull();

    const updatedPickup = await prisma.listing.findUniqueOrThrow({
      where: { id: pickupListing.id },
      select: { bodyType: true, cancellationPolicy: true },
    });
    expect(updatedPickup.bodyType).toBe('TRUCK');
    expect(updatedPickup.cancellationPolicy).toBe('FLEXIBLE');

    const updatedService = await prisma.carService.findUniqueOrThrow({
      where: { id: service.id },
      select: { specializations: true },
    });
    expect([...updatedService.specializations].sort()).toEqual(['AC_REPAIR', 'OIL_AND_FILTERS']);
  });
});
