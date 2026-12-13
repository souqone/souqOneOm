/**
 * Real PostgreSQL check of the one-time home feed fill.
 * Runs only with RUN_DB_CONCURRENCY_TESTS=1 or a local DATABASE_URL on port 5433,
 * like the other *.db.spec.ts files. It creates and drops its own database.
 */
import { execSync } from 'child_process';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { runFeedBackfill, parseBackfillArgs } from './feed-backfill.standalone';

const TEST_DB_NAME = 'home_feed_backfill_test_db';

function getLocalDbUrls() {
  const rawUrl =
    process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5433/postgres';
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') return null;
  const base = new URL(parsed.toString());
  base.pathname = '/postgres';
  const test = new URL(parsed.toString());
  test.pathname = `/${TEST_DB_NAME}`;
  return { baseUrl: base.toString(), testDbUrl: test.toString() };
}

const dbConfig = getLocalDbUrls();
const shouldRun =
  (process.env.RUN_DB_CONCURRENCY_TESTS === '1' || process.env.DATABASE_URL?.includes('5433')) &&
  dbConfig !== null;
const describeOrSkip = shouldRun ? describe : describe.skip;

describe('parseBackfillArgs', () => {
  it('fills every section by default and reads --dry-run and --type', () => {
    expect(parseBackfillArgs([])).toEqual({
      dryRun: false,
      types: [
        'LISTING',
        'BUS_LISTING',
        'EQUIPMENT_LISTING',
        'SPARE_PART',
        'CAR_SERVICE',
        'OPERATOR_LISTING',
      ],
    });
    expect(parseBackfillArgs(['--dry-run', '--type=spare_part,LISTING'])).toEqual({
      dryRun: true,
      types: ['SPARE_PART', 'LISTING'],
    });
  });

  it('refuses an unknown type instead of silently doing nothing', () => {
    expect(() => parseBackfillArgs(['--type=JOB'])).toThrow('Unknown --type JOB');
  });
});

describeOrSkip('Home feed backfill on real PostgreSQL', () => {
  let prisma: PrismaClient;
  const log = { log: jest.fn(), warn: jest.fn() };

  beforeAll(async () => {
    const bootstrap = new PrismaClient({ datasources: { db: { url: dbConfig!.baseUrl } } });
    await bootstrap.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${TEST_DB_NAME}" WITH (FORCE);`);
    await bootstrap.$executeRawUnsafe(`CREATE DATABASE "${TEST_DB_NAME}";`);
    await bootstrap.$disconnect();
    execSync('npx prisma db push --skip-generate --accept-data-loss', {
      cwd: path.resolve(__dirname, '..', '..'),
      env: { ...process.env, DATABASE_URL: dbConfig!.testDbUrl },
      stdio: 'pipe',
    });
    prisma = new PrismaClient({ datasources: { db: { url: dbConfig!.testDbUrl } } });
    await prisma.$connect();

    await prisma.user.create({ data: { id: 'u1', username: 'u1', email: 'u1@example.com' } });
    const car = (id: string, status: 'ACTIVE' | 'SOLD') => ({
      id,
      slug: id,
      title: id,
      description: 'd',
      make: 'Nissan',
      model: 'Patrol',
      year: 2019,
      price: '8000.00',
      status,
      sellerId: 'u1',
    });
    await prisma.listing.createMany({
      data: [car('c1', 'ACTIVE'), car('c2', 'ACTIVE'), car('c3', 'SOLD')],
    });
  }, 60000);

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
    const bootstrap = new PrismaClient({ datasources: { db: { url: dbConfig!.baseUrl } } });
    await bootstrap.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${TEST_DB_NAME}" WITH (FORCE);`);
    await bootstrap.$disconnect();
  });

  it('counts without writing on a dry run', async () => {
    const result = await runFeedBackfill(
      prisma as unknown as PrismaService,
      parseBackfillArgs(['--dry-run']),
      log,
    );
    expect(result.types.find((t) => t.entityType === 'LISTING')).toMatchObject({
      visible: 2,
      upsertedVisible: 0,
    });
    expect(result.scored).toBeUndefined();
    expect(await prisma.feedItem.count()).toBe(0);
  });

  it('fills only visible listings, then scores them', async () => {
    const result = await runFeedBackfill(
      prisma as unknown as PrismaService,
      parseBackfillArgs([]),
      log,
    );
    expect(result.types.find((t) => t.entityType === 'LISTING')).toMatchObject({
      visible: 2,
      upsertedVisible: 2,
      failed: 0,
    });
    expect(result.scored).toBe(2);
    const rows = await prisma.feedItem.findMany({ orderBy: { entityId: 'asc' } });
    expect(rows.map((r) => r.entityId)).toEqual(['c1', 'c2']);
    expect(rows.every((r) => r.isVisible && r.scoredAt !== null)).toBe(true);
  });

  it('can run again without creating extra rows', async () => {
    await runFeedBackfill(
      prisma as unknown as PrismaService,
      parseBackfillArgs(['--type=LISTING']),
      log,
    );
    expect(await prisma.feedItem.count()).toBe(2);
  });
});
