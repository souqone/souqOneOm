/**
 * Real PostgreSQL check of the home feed drift check (visible-id queries and healing).
 * Runs only with RUN_DB_CONCURRENCY_TESTS=1 or a local DATABASE_URL on port 5433,
 * like the other *.db.spec.ts files. It creates and drops its own database.
 */
import { execSync } from 'child_process';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { FeedProjectionService } from './feed-projection.service';
import { FeedDriftCheckService } from './feed-drift-check.service';
import { RedisService } from '../redis/redis.service';
import { Queue } from 'bull';

const TEST_DB_NAME = 'home_feed_drift_test_db';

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

describeOrSkip('Home feed drift check on real PostgreSQL', () => {
  let prisma: PrismaClient;
  let projection: FeedProjectionService;
  let drift: FeedDriftCheckService;
  const queued: { entityType: string; entityId: string }[] = [];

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
    const p = prisma as unknown as PrismaService;
    projection = new FeedProjectionService(p);
    const queue = {
      addBulk: jest.fn(async (jobs: { data: { entityType: string; entityId: string } }[]) => {
        for (const j of jobs) queued.push(j.data);
        return [];
      }),
    };
    drift = new FeedDriftCheckService(
      p,
      { isReady: () => false } as unknown as RedisService,
      queue as unknown as Queue,
    );

    await prisma.user.createMany({
      data: [
        { id: 'u-active', username: 'u-active', email: 'u-active@example.com' },
        { id: 'u-banned', username: 'u-banned', email: 'u-banned@example.com', status: 'BANNED' },
      ],
    });
    const car = (id: string, sellerId: string, status: 'ACTIVE' | 'SOLD' = 'ACTIVE') => ({
      id,
      slug: id,
      title: id,
      description: 'd',
      make: 'Toyota',
      model: 'Hilux',
      year: 2021,
      price: '1000.00',
      status,
      sellerId,
    });
    await prisma.listing.createMany({
      data: [
        car('in-sync', 'u-active'),
        car('no-feed-row', 'u-active'),
        car('banned-owner', 'u-banned'),
      ],
    });
    await projection.project('LISTING', 'in-sync');
    await projection.project('LISTING', 'banned-owner');
    // A feed row that says visible while the listing was sold without an event reaching the feed.
    await prisma.listing.create({ data: car('sold-quietly', 'u-active') });
    await projection.project('LISTING', 'sold-quietly');
    await prisma.listing.update({ where: { id: 'sold-quietly' }, data: { status: 'SOLD' } });
  }, 60000);

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
    const bootstrap = new PrismaClient({ datasources: { db: { url: dbConfig!.baseUrl } } });
    await bootstrap.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${TEST_DB_NAME}" WITH (FORCE);`);
    await bootstrap.$disconnect();
  });

  it('finds the missing and the stale rows by the search visibility rule', async () => {
    const result = await drift.checkAndHeal();
    const cars = result.types.find((t) => t.entityType === 'LISTING')!;
    expect(cars).toMatchObject({
      sourceVisible: 2,
      feedVisible: 2,
      missing: 1,
      stale: 1,
      enqueued: 2,
    });
    expect(queued.map((q) => q.entityId).sort()).toEqual(['no-feed-row', 'sold-quietly']);
    expect(result.types.every((t) => !t.error)).toBe(true);
  });

  it('reports nothing once the queued jobs have run', async () => {
    for (const q of queued.splice(0)) await projection.project('LISTING', q.entityId);
    const result = await drift.checkAndHeal();
    expect(result.types.every((t) => t.missing === 0 && t.stale === 0)).toBe(true);
    expect(queued).toHaveLength(0);
  });
});
