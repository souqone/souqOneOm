import * as path from 'path';
import { execFileSync, spawnSync } from 'child_process';
import { PrismaClient } from '@prisma/client';

const API_ROOT = path.resolve(__dirname, '../..');
const EXPAND_MIGRATION = migrationFile('20261215233000_add_deal_type_expand');
const CONTRACT_MIGRATION = migrationFile('20261221235311_drop_legacy_deal_type');

/** Every legacy object 3b must remove, as `kind name`, sorted. */
const LEGACY_OBJECTS = [
  'column bus_listings.busListingType',
  'column equipment_listings.listingType',
  'function sync_bus_deal_type_from_legacy',
  'function sync_equipment_deal_type_from_legacy',
  'index bus_listings_busListingType_idx',
  'index equipment_listings_equipmentType_listingType_status_created_idx',
  'index equipment_listings_listingType_idx',
  'trigger trg_bus_listings_sync_deal_type',
  'trigger trg_equipment_listings_sync_deal_type',
  'type BusListingType',
  'type EquipmentListingType',
];

const LEGACY_OBJECTS_QUERY = `
  SELECT 'column ' || table_name || '.' || column_name AS object FROM information_schema.columns
   WHERE table_schema = 'public'
     AND (table_name, column_name) IN (('bus_listings', 'busListingType'), ('equipment_listings', 'listingType'))
  UNION ALL SELECT 'type ' || typname FROM pg_type WHERE typname IN ('BusListingType', 'EquipmentListingType')
  UNION ALL SELECT 'index ' || indexname FROM pg_indexes
   WHERE indexname IN ('bus_listings_busListingType_idx', 'equipment_listings_listingType_idx',
                       'equipment_listings_equipmentType_listingType_status_created_idx')
  UNION ALL SELECT 'trigger ' || tgname FROM pg_trigger
   WHERE tgname IN ('trg_bus_listings_sync_deal_type', 'trg_equipment_listings_sync_deal_type')
  UNION ALL SELECT 'function ' || proname FROM pg_proc
   WHERE proname IN ('sync_bus_deal_type_from_legacy', 'sync_equipment_deal_type_from_legacy')`;

interface DealTypeRows {
  buses: Array<{ id: string; dealType: string; hasContract: boolean }>;
  equipment: Array<{ id: string; dealType: string }>;
  parts: Array<{ id: string; dealType: string }>;
}

interface ColumnNullability {
  table_name: string;
  column_name: string;
  is_nullable: string;
}

interface SeedOwner {
  governorateId: number;
  wilayaId: number;
  userId: string;
}

function migrationFile(name: string): string {
  return path.join('prisma', 'migrations', name, 'migration.sql');
}

function buildTempDbUrl(baseUrl: string, dbName: string): string {
  const parsed = new URL(baseUrl);
  parsed.pathname = `/${dbName}`;
  return parsed.toString();
}

describe('Chain Test — dealType expand (3a) and contract (3b) migrations (throwaway DB)', () => {
  const baseUrl = process.env.DATABASE_URL ?? '';
  const tempDbName = `carone_mig3b_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  let adminPrisma: PrismaClient;
  let tempPrisma: PrismaClient;
  let tempDbUrl: string;
  let owner: SeedOwner;
  let afterExpand: DealTypeRows;
  let afterExpandColumns: ColumnNullability[];
  let afterExpandObjects: string[];
  let afterContract: DealTypeRows;
  let afterContractObjects: string[];

  const prismaCliOptions = () => ({
    cwd: API_ROOT,
    env: { ...process.env, DATABASE_URL: tempDbUrl },
    shell: process.platform === 'win32',
  });

  const applySqlFile = (file: string) =>
    execFileSync(
      'npx',
      ['prisma', 'db', 'execute', '--file', file, '--schema', 'prisma/schema.prisma'],
      { ...prismaCliOptions(), stdio: 'pipe' },
    );

  const runSql = async (statements: string[]) => {
    for (const statement of statements) {
      await tempPrisma.$executeRawUnsafe(statement);
    }
  };

  const readLegacyObjects = async () => {
    const rows = await tempPrisma.$queryRawUnsafe<Array<{ object: string }>>(LEGACY_OBJECTS_QUERY);
    return rows.map((row) => row.object).sort();
  };

  const readDealTypeRows = async (): Promise<DealTypeRows> => ({
    buses: await tempPrisma.$queryRawUnsafe(
      `SELECT id, "dealType"::text AS "dealType", "hasContract" FROM "bus_listings" ORDER BY id`,
    ),
    equipment: await tempPrisma.$queryRawUnsafe(
      `SELECT id, "dealType"::text AS "dealType" FROM "equipment_listings" ORDER BY id`,
    ),
    parts: await tempPrisma.$queryRawUnsafe(
      `SELECT id, "dealType"::text AS "dealType" FROM "spare_parts" ORDER BY id`,
    ),
  });

  /** Reverts the throwaway DB to the pre-3a shape, with the legacy indexes as prod has them. */
  const rebuildPreExpandSchema = () =>
    runSql([
      `CREATE TYPE "BusListingType" AS ENUM ('BUS_SALE', 'BUS_SALE_WITH_CONTRACT', 'BUS_RENT')`,
      `CREATE TYPE "EquipmentListingType" AS ENUM ('EQUIPMENT_SALE', 'EQUIPMENT_RENT', 'EQUIPMENT_WANTED')`,
      `ALTER TABLE "bus_listings" ADD COLUMN "busListingType" "BusListingType" NOT NULL DEFAULT 'BUS_SALE', DROP COLUMN "dealType", DROP COLUMN "hasContract"`,
      `ALTER TABLE "bus_listings" ALTER COLUMN "busListingType" DROP DEFAULT`,
      `ALTER TABLE "equipment_listings" ADD COLUMN "listingType" "EquipmentListingType" NOT NULL DEFAULT 'EQUIPMENT_SALE', DROP COLUMN "dealType"`,
      `ALTER TABLE "equipment_listings" ALTER COLUMN "listingType" DROP DEFAULT`,
      `ALTER TABLE "spare_parts" DROP COLUMN "dealType"`,
      `CREATE INDEX "bus_listings_busListingType_idx" ON "bus_listings"("busListingType")`,
      `CREATE INDEX "equipment_listings_listingType_idx" ON "equipment_listings"("listingType")`,
      `CREATE INDEX "equipment_listings_equipmentType_listingType_status_created_idx" ON "equipment_listings"("equipmentType", "listingType", "status", "createdAt" DESC)`,
    ]);

  const seedOwner = async (): Promise<SeedOwner> => {
    const [governorate] = await tempPrisma.$queryRawUnsafe<Array<{ id: number }>>(
      `INSERT INTO "governorates" ("nameAr", "nameEn") VALUES ('مسقط', 'Muscat') RETURNING id`,
    );
    const [wilaya] = await tempPrisma.$queryRawUnsafe<Array<{ id: number }>>(
      `INSERT INTO "wilayas" ("nameAr", "nameEn", "governorateId") VALUES ('السيب', 'Seeb', $1) RETURNING id`,
      governorate.id,
    );
    const userId = 'u_mig3b';
    await tempPrisma.$executeRawUnsafe(
      `INSERT INTO "users" ("id", "email", "username", "passwordHash", "isVerified", "updatedAt") VALUES ($1, 'mig3b@example.test', $1, 'hash', true, NOW())`,
      userId,
    );
    return { governorateId: governorate.id, wilayaId: wilaya.id, userId };
  };

  const seedPreExpandRows = async ({ governorateId, wilayaId, userId }: SeedOwner) => {
    const ids = [governorateId, wilayaId, userId];
    await tempPrisma.$executeRawUnsafe(
      `INSERT INTO "bus_listings" ("id", "title", "slug", "description", "busListingType", "busType", "make", "model", "year", "capacity", "governorateId", "wilayaId", "userId", "updatedAt")
       VALUES
         ('bus_sale', 'Bus Sale', 'bus-sale', 'desc', 'BUS_SALE', 'COASTER', 'Toyota', 'Coaster', 2022, 30, $1, $2, $3, NOW()),
         ('bus_contract', 'Bus Contract', 'bus-contract', 'desc', 'BUS_SALE_WITH_CONTRACT', 'COASTER', 'Toyota', 'Coaster', 2022, 30, $1, $2, $3, NOW()),
         ('bus_rent', 'Bus Rent', 'bus-rent', 'desc', 'BUS_RENT', 'COASTER', 'Toyota', 'Coaster', 2022, 30, $1, $2, $3, NOW())`,
      ...ids,
    );
    await tempPrisma.$executeRawUnsafe(
      `INSERT INTO "equipment_listings" ("id", "title", "slug", "description", "equipmentType", "listingType", "governorateId", "wilayaId", "userId", "updatedAt")
       VALUES
         ('eq_sale', 'Eq Sale', 'eq-sale', 'desc', 'EXCAVATOR', 'EQUIPMENT_SALE', $1, $2, $3, NOW()),
         ('eq_rent', 'Eq Rent', 'eq-rent', 'desc', 'EXCAVATOR', 'EQUIPMENT_RENT', $1, $2, $3, NOW()),
         ('eq_wanted', 'Eq Wanted', 'eq-wanted', 'desc', 'EXCAVATOR', 'EQUIPMENT_WANTED', $1, $2, $3, NOW())`,
      ...ids,
    );
    await tempPrisma.$executeRawUnsafe(
      `INSERT INTO "spare_parts" ("id", "title", "slug", "description", "partCategory", "compatibleMakes", "compatibleModels", "price", "governorateId", "wilayaId", "sellerId", "updatedAt")
       VALUES ('part_1', 'Part 1', 'part-1', 'desc', 'BRAKES', ARRAY['Toyota'], ARRAY[]::text[], 25, $1, $2, $3, NOW())`,
      ...ids,
    );
  };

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
      { ...prismaCliOptions(), stdio: 'pipe' },
    );

    tempPrisma = new PrismaClient({ datasources: { db: { url: tempDbUrl } } });
    await tempPrisma.$connect();

    await rebuildPreExpandSchema();
    owner = await seedOwner();
    await seedPreExpandRows(owner);

    applySqlFile(EXPAND_MIGRATION);
    afterExpand = await readDealTypeRows();
    afterExpandObjects = await readLegacyObjects();
    afterExpandColumns = await tempPrisma.$queryRawUnsafe<ColumnNullability[]>(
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

    applySqlFile(CONTRACT_MIGRATION);
    afterContract = await readDealTypeRows();
    afterContractObjects = await readLegacyObjects();
  });

  afterAll(async () => {
    await tempPrisma?.$disconnect();
    await adminPrisma?.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${tempDbName}" WITH (FORCE)`);
    await adminPrisma?.$disconnect();
  });

  it('3a backfills dealType and hasContract and keeps the legacy columns nullable', () => {
    expect(afterExpand).toEqual({
      buses: [
        { id: 'bus_contract', dealType: 'SALE', hasContract: true },
        { id: 'bus_rent', dealType: 'RENTAL', hasContract: false },
        { id: 'bus_sale', dealType: 'SALE', hasContract: false },
      ],
      equipment: [
        { id: 'eq_rent', dealType: 'RENTAL' },
        { id: 'eq_sale', dealType: 'SALE' },
        { id: 'eq_wanted', dealType: 'WANTED' },
      ],
      parts: [{ id: 'part_1', dealType: 'SALE' }],
    });
    expect(afterExpandColumns).toEqual([
      { table_name: 'bus_listings', column_name: 'busListingType', is_nullable: 'YES' },
      { table_name: 'bus_listings', column_name: 'dealType', is_nullable: 'NO' },
      { table_name: 'equipment_listings', column_name: 'dealType', is_nullable: 'NO' },
      { table_name: 'equipment_listings', column_name: 'listingType', is_nullable: 'YES' },
      { table_name: 'spare_parts', column_name: 'dealType', is_nullable: 'NO' },
    ]);
  });

  it('3b drops every legacy object and keeps each row dealType and hasContract', () => {
    expect(afterExpandObjects).toEqual(LEGACY_OBJECTS);
    expect(afterContractObjects).toEqual([]);
    expect(afterContract).toEqual(afterExpand);
  });

  it('Prisma creates and updates bus and equipment listings after 3b', async () => {
    const { governorateId, wilayaId, userId } = owner;
    const shared = { description: 'desc', governorateId, wilayaId, userId };

    const bus = await tempPrisma.busListing.create({
      data: {
        ...shared,
        title: 'New Bus',
        slug: 'new-bus',
        busType: 'COASTER',
        make: 'Toyota',
        model: 'Coaster',
        year: 2023,
        capacity: 30,
      },
    });
    const equipment = await tempPrisma.equipmentListing.create({
      data: { ...shared, title: 'New Crane', slug: 'new-crane', equipmentType: 'CRANE' },
    });

    await expect(
      tempPrisma.busListing.update({
        where: { id: bus.id },
        data: { dealType: 'RENTAL', hasContract: true },
      }),
    ).resolves.toMatchObject({ dealType: 'RENTAL', hasContract: true });
    await expect(
      tempPrisma.equipmentListing.update({
        where: { id: equipment.id },
        data: { dealType: 'WANTED' },
      }),
    ).resolves.toMatchObject({ dealType: 'WANTED' });
  });

  it('leaves the migrated database identical to schema.prisma', () => {
    const diff = spawnSync(
      'npx',
      [
        'prisma', 'migrate', 'diff',
        '--from-url', tempDbUrl,
        '--to-schema-datamodel', 'prisma/schema.prisma',
        '--exit-code',
      ],
      { ...prismaCliOptions(), encoding: 'utf8' },
    );

    expect({ status: diff.status, output: diff.stdout.trim() }).toEqual({
      status: 0,
      output: 'No difference detected.',
    });
  });
});
