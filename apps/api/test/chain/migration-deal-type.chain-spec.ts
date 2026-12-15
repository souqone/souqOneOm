import * as path from 'path';
import { execFileSync } from 'child_process';
import { PrismaClient } from '@prisma/client';

const API_ROOT = path.resolve(__dirname, '../..');
const MIGRATION_FILE = path.join(
  'prisma',
  'migrations',
  '20261215233000_add_deal_type_expand',
  'migration.sql',
);

function buildTempDbUrl(baseUrl: string, dbName: string): string {
  const parsed = new URL(baseUrl);
  parsed.pathname = `/${dbName}`;
  return parsed.toString();
}

describe('Chain Test — TASK 3a Expand Migration & Overlap Triggers (throwaway DB)', () => {
  const baseUrl = process.env.DATABASE_URL ?? '';
  const tempDbName = `carone_mig3a_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  let adminPrisma: PrismaClient;
  let tempPrisma: PrismaClient;
  let tempDbUrl: string;

  beforeAll(async () => {
    if (!baseUrl || (!baseUrl.includes('localhost') && !baseUrl.includes('127.0.0.1'))) {
      throw new Error('Refusing to run migration test against a non-local DATABASE_URL');
    }

    adminPrisma = new PrismaClient({ datasources: { db: { url: baseUrl } } });
    await adminPrisma.$connect();
    await adminPrisma.$executeRawUnsafe(`CREATE DATABASE "${tempDbName}"`);

    tempDbUrl = buildTempDbUrl(baseUrl, tempDbName);
    execFileSync(
      'npx',
      ['prisma', 'db', 'push', '--skip-generate', '--accept-data-loss', '--schema', 'prisma/schema.prisma'],
      {
        cwd: API_ROOT,
        env: { ...process.env, DATABASE_URL: tempDbUrl },
        stdio: 'pipe',
        shell: process.platform === 'win32',
      },
    );

    tempPrisma = new PrismaClient({ datasources: { db: { url: tempDbUrl } } });
    await tempPrisma.$connect();

    // Revert the throwaway DB to the pre-3a OLD schema shape
    await tempPrisma.$executeRawUnsafe(
      `CREATE TYPE "BusListingType" AS ENUM ('BUS_SALE', 'BUS_SALE_WITH_CONTRACT', 'BUS_RENT')`,
    );
    await tempPrisma.$executeRawUnsafe(
      `CREATE TYPE "EquipmentListingType" AS ENUM ('EQUIPMENT_SALE', 'EQUIPMENT_RENT', 'EQUIPMENT_WANTED')`,
    );
    await tempPrisma.$executeRawUnsafe(
      `ALTER TABLE "bus_listings" ADD COLUMN "busListingType" "BusListingType" NOT NULL DEFAULT 'BUS_SALE', DROP COLUMN "dealType", DROP COLUMN "hasContract"`,
    );
    await tempPrisma.$executeRawUnsafe(
      `ALTER TABLE "bus_listings" ALTER COLUMN "busListingType" DROP DEFAULT`,
    );
    await tempPrisma.$executeRawUnsafe(
      `ALTER TABLE "equipment_listings" ADD COLUMN "listingType" "EquipmentListingType" NOT NULL DEFAULT 'EQUIPMENT_SALE', DROP COLUMN "dealType"`,
    );
    await tempPrisma.$executeRawUnsafe(
      `ALTER TABLE "equipment_listings" ALTER COLUMN "listingType" DROP DEFAULT`,
    );
    await tempPrisma.$executeRawUnsafe(`ALTER TABLE "spare_parts" DROP COLUMN "dealType"`);
  });

  afterAll(async () => {
    if (tempPrisma) {
      await tempPrisma.$disconnect().catch(() => {});
    }
    if (adminPrisma) {
      await adminPrisma
        .$executeRawUnsafe(`DROP DATABASE IF EXISTS "${tempDbName}" WITH (FORCE)`)
        .catch(() => {});
      await adminPrisma.$disconnect().catch(() => {});
    }
  });

  it('backfills legacy rows, keeps legacy columns nullable, and handles old-container INSERT/UPDATE triggers', async () => {
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const govRows = await tempPrisma.$queryRawUnsafe<Array<{ id: number }>>(
      `INSERT INTO "governorates" ("nameAr", "nameEn") VALUES ('مسقط', 'Muscat') RETURNING id`,
    );
    const govId = govRows[0].id;

    const wilayaRows = await tempPrisma.$queryRawUnsafe<Array<{ id: number }>>(
      `INSERT INTO "wilayas" ("nameAr", "nameEn", "governorateId") VALUES ('السيب', 'Seeb', $1) RETURNING id`,
      govId,
    );
    const wilayaId = wilayaRows[0].id;

    const userId = `u_mig3a_${suffix}`;
    await tempPrisma.$executeRawUnsafe(
      `INSERT INTO "users" ("id", "email", "username", "passwordHash", "isVerified", "updatedAt") VALUES ($1, $2, $3, 'hash', true, NOW())`,
      userId,
      `mig3a_${suffix}@example.test`,
      `mig3a_${suffix}`,
    );

    // 1. Insert old-shape rows before running the migration
    await tempPrisma.$executeRawUnsafe(
      `INSERT INTO "bus_listings" ("id", "title", "slug", "description", "busListingType", "busType", "make", "model", "year", "capacity", "governorateId", "wilayaId", "userId", "updatedAt")
       VALUES
         ('bus_sale', 'Bus Sale', 'bus-sale-${suffix}', 'desc', 'BUS_SALE', 'COASTER', 'Toyota', 'Coaster', 2022, 30, $1, $2, $3, NOW()),
         ('bus_contract', 'Bus Contract', 'bus-contract-${suffix}', 'desc', 'BUS_SALE_WITH_CONTRACT', 'COASTER', 'Toyota', 'Coaster', 2022, 30, $1, $2, $3, NOW()),
         ('bus_rent', 'Bus Rent', 'bus-rent-${suffix}', 'desc', 'BUS_RENT', 'COASTER', 'Toyota', 'Coaster', 2022, 30, $1, $2, $3, NOW())`,
      govId,
      wilayaId,
      userId,
    );

    await tempPrisma.$executeRawUnsafe(
      `INSERT INTO "equipment_listings" ("id", "title", "slug", "description", "equipmentType", "listingType", "governorateId", "wilayaId", "userId", "updatedAt")
       VALUES
         ('eq_sale', 'Eq Sale', 'eq-sale-${suffix}', 'desc', 'EXCAVATOR', 'EQUIPMENT_SALE', $1, $2, $3, NOW()),
         ('eq_rent', 'Eq Rent', 'eq-rent-${suffix}', 'desc', 'EXCAVATOR', 'EQUIPMENT_RENT', $1, $2, $3, NOW()),
         ('eq_wanted', 'Eq Wanted', 'eq-wanted-${suffix}', 'desc', 'EXCAVATOR', 'EQUIPMENT_WANTED', $1, $2, $3, NOW())`,
      govId,
      wilayaId,
      userId,
    );

    await tempPrisma.$executeRawUnsafe(
      `INSERT INTO "spare_parts" ("id", "title", "slug", "description", "partCategory", "compatibleMakes", "compatibleModels", "price", "governorateId", "wilayaId", "sellerId", "updatedAt")
       VALUES ('part_1', 'Part 1', 'part-1-${suffix}', 'desc', 'BRAKES', ARRAY['Toyota'], ARRAY[]::text[], 25, $1, $2, $3, NOW())`,
      govId,
      wilayaId,
      userId,
    );

    // 2. Run the real migration file against the throwaway DB
    execFileSync(
      'npx',
      ['prisma', 'db', 'execute', '--file', MIGRATION_FILE, '--schema', 'prisma/schema.prisma'],
      {
        cwd: API_ROOT,
        env: { ...process.env, DATABASE_URL: tempDbUrl },
        stdio: 'pipe',
        shell: process.platform === 'win32',
      },
    );

    // 3. Assert backfill conversions
    const buses = await tempPrisma.$queryRawUnsafe<
      Array<{ id: string; dealType: string; hasContract: boolean }>
    >(`SELECT id, "dealType"::text AS "dealType", "hasContract" FROM "bus_listings" ORDER BY id`);
    expect(buses).toEqual([
      { id: 'bus_contract', dealType: 'SALE', hasContract: true },
      { id: 'bus_rent', dealType: 'RENTAL', hasContract: false },
      { id: 'bus_sale', dealType: 'SALE', hasContract: false },
    ]);

    const equips = await tempPrisma.$queryRawUnsafe<Array<{ id: string; dealType: string }>>(
      `SELECT id, "dealType"::text AS "dealType" FROM "equipment_listings" ORDER BY id`,
    );
    expect(equips).toEqual([
      { id: 'eq_rent', dealType: 'RENTAL' },
      { id: 'eq_sale', dealType: 'SALE' },
      { id: 'eq_wanted', dealType: 'WANTED' },
    ]);

    const parts = await tempPrisma.$queryRawUnsafe<Array<{ id: string; dealType: string }>>(
      `SELECT id, "dealType"::text AS "dealType" FROM "spare_parts" WHERE id = 'part_1'`,
    );
    expect(parts).toEqual([{ id: 'part_1', dealType: 'SALE' }]);

    // 4. Assert dealType is NOT NULL and legacy columns are nullable
    const colInfo = await tempPrisma.$queryRawUnsafe<
      Array<{ table_name: string; column_name: string; is_nullable: string }>
    >(
      `SELECT table_name, column_name, is_nullable
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND (
           (table_name = 'bus_listings' AND column_name IN ('dealType', 'busListingType'))
           OR (table_name = 'equipment_listings' AND column_name IN ('dealType', 'listingType'))
           OR (table_name = 'spare_parts' AND column_name = 'dealType')
         )
       ORDER BY table_name, column_name`,
    );
    expect(colInfo).toEqual([
      { table_name: 'bus_listings', column_name: 'busListingType', is_nullable: 'YES' },
      { table_name: 'bus_listings', column_name: 'dealType', is_nullable: 'NO' },
      { table_name: 'equipment_listings', column_name: 'dealType', is_nullable: 'NO' },
      { table_name: 'equipment_listings', column_name: 'listingType', is_nullable: 'YES' },
      { table_name: 'spare_parts', column_name: 'dealType', is_nullable: 'NO' },
    ]);

    // 5. Overlap test (old container INSERT with ONLY legacy column; DEFAULT 'SALE' applies before BEFORE INSERT)
    await tempPrisma.$executeRawUnsafe(
      `INSERT INTO "bus_listings" ("id", "title", "slug", "description", "busListingType", "busType", "make", "model", "year", "capacity", "governorateId", "wilayaId", "userId", "updatedAt")
       VALUES
         ('old_bus_rent', 'Old Bus Rent', 'old-bus-rent-${suffix}', 'desc', 'BUS_RENT', 'COASTER', 'Toyota', 'Coaster', 2022, 30, $1, $2, $3, NOW()),
         ('old_bus_contract', 'Old Bus Contract', 'old-bus-contract-${suffix}', 'desc', 'BUS_SALE_WITH_CONTRACT', 'COASTER', 'Toyota', 'Coaster', 2022, 30, $1, $2, $3, NOW())`,
      govId,
      wilayaId,
      userId,
    );
    const oldInsertedBuses = await tempPrisma.$queryRawUnsafe<
      Array<{ id: string; dealType: string; hasContract: boolean }>
    >(
      `SELECT id, "dealType"::text AS "dealType", "hasContract" FROM "bus_listings" WHERE id IN ('old_bus_rent', 'old_bus_contract') ORDER BY id`,
    );
    expect(oldInsertedBuses).toEqual([
      { id: 'old_bus_contract', dealType: 'SALE', hasContract: true },
      { id: 'old_bus_rent', dealType: 'RENTAL', hasContract: false },
    ]);

    await tempPrisma.$executeRawUnsafe(
      `INSERT INTO "equipment_listings" ("id", "title", "slug", "description", "equipmentType", "listingType", "governorateId", "wilayaId", "userId", "updatedAt")
       VALUES
         ('old_eq_rent', 'Old Eq Rent', 'old-eq-rent-${suffix}', 'desc', 'EXCAVATOR', 'EQUIPMENT_RENT', $1, $2, $3, NOW()),
         ('old_eq_wanted', 'Old Eq Wanted', 'old-eq-wanted-${suffix}', 'desc', 'EXCAVATOR', 'EQUIPMENT_WANTED', $1, $2, $3, NOW())`,
      govId,
      wilayaId,
      userId,
    );
    const oldInsertedEquips = await tempPrisma.$queryRawUnsafe<
      Array<{ id: string; dealType: string }>
    >(
      `SELECT id, "dealType"::text AS "dealType" FROM "equipment_listings" WHERE id IN ('old_eq_rent', 'old_eq_wanted') ORDER BY id`,
    );
    expect(oldInsertedEquips).toEqual([
      { id: 'old_eq_rent', dealType: 'RENTAL' },
      { id: 'old_eq_wanted', dealType: 'WANTED' },
    ]);

    // 6. Overlap test (UPDATE legacy column only -> dealType follows)
    await tempPrisma.$executeRawUnsafe(
      `UPDATE "bus_listings" SET "busListingType" = 'BUS_RENT' WHERE id = 'bus_sale'`,
    );
    await tempPrisma.$executeRawUnsafe(
      `UPDATE "equipment_listings" SET "listingType" = 'EQUIPMENT_WANTED' WHERE id = 'eq_sale'`,
    );
    const afterLegacyUpdateBus = await tempPrisma.$queryRawUnsafe<
      Array<{ dealType: string; hasContract: boolean }>
    >(`SELECT "dealType"::text AS "dealType", "hasContract" FROM "bus_listings" WHERE id = 'bus_sale'`);
    expect(afterLegacyUpdateBus[0]).toEqual({ dealType: 'RENTAL', hasContract: false });

    const afterLegacyUpdateEq = await tempPrisma.$queryRawUnsafe<Array<{ dealType: string }>>(
      `SELECT "dealType"::text AS "dealType" FROM "equipment_listings" WHERE id = 'eq_sale'`,
    );
    expect(afterLegacyUpdateEq[0]).toEqual({ dealType: 'WANTED' });

    // 7. New container UPDATE of dealType only -> dealType is kept
    await tempPrisma.$executeRawUnsafe(
      `UPDATE "bus_listings" SET "dealType" = 'SALE' WHERE id = 'bus_sale'`,
    );
    await tempPrisma.$executeRawUnsafe(
      `UPDATE "equipment_listings" SET "dealType" = 'RENTAL' WHERE id = 'eq_sale'`,
    );
    const afterNewUpdateBus = await tempPrisma.$queryRawUnsafe<Array<{ dealType: string }>>(
      `SELECT "dealType"::text AS "dealType" FROM "bus_listings" WHERE id = 'bus_sale'`,
    );
    expect(afterNewUpdateBus[0].dealType).toBe('SALE');

    const afterNewUpdateEq = await tempPrisma.$queryRawUnsafe<Array<{ dealType: string }>>(
      `SELECT "dealType"::text AS "dealType" FROM "equipment_listings" WHERE id = 'eq_sale'`,
    );
    expect(afterNewUpdateEq[0].dealType).toBe('RENTAL');
  });
});
