/**
 * Real PostgreSQL check of the minute flush from the Redis buffer into
 * listing_daily_stats, which uses raw SQL. Runs only with
 * RUN_DB_CONCURRENCY_TESTS=1 or a local DATABASE_URL on port 5433.
 */
import { execSync } from 'child_process';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { FeedInterestsWriter } from './feed-interests.writer';
import { FeedStatsBuffer } from './feed-stats.buffer';
import { fakeRedisService } from './__tests__/fake-redis';

const TEST_DB_NAME = 'home_feed_stats_test_db';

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

describeOrSkip('Home stats flush on real PostgreSQL', () => {
  let prisma: PrismaClient;
  let buffer: FeedStatsBuffer;
  let writer: FeedInterestsWriter;

  beforeAll(async () => {
    const bootstrap = new PrismaClient({ datasources: { db: { url: dbConfig!.baseUrl } } });
    await bootstrap.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${TEST_DB_NAME}" WITH (FORCE);`);
    await bootstrap.$executeRawUnsafe(`CREATE DATABASE "${TEST_DB_NAME}";`);
    await bootstrap.$disconnect();
    execSync('npx prisma db push --skip-generate --accept-data-loss', {
      cwd: path.resolve(__dirname, '..', '..', '..'),
      env: { ...process.env, DATABASE_URL: dbConfig!.testDbUrl },
      stdio: 'pipe',
    });
    prisma = new PrismaClient({ datasources: { db: { url: dbConfig!.testDbUrl } } });
    await prisma.$connect();
    writer = new FeedInterestsWriter(
      prisma as unknown as PrismaService,
      fakeRedisService() as unknown as RedisService,
    );
    buffer = new FeedStatsBuffer(
      prisma as unknown as PrismaService,
      fakeRedisService() as unknown as RedisService,
    );
  }, 120_000);

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('writes whole counts, adds to an existing day and keeps half units for later', async () => {
    const day = '2026-12-13';
    await buffer.add([
      { entityType: 'LISTING', entityId: 'l1', day, metric: 'impressions', units: 2 },
      { entityType: 'LISTING', entityId: 'l1', day, metric: 'impressions', units: 2 },
      { entityType: 'LISTING', entityId: 'l1', day, metric: 'favorites', units: 1 },
      { entityType: 'CAR_SERVICE', entityId: 's1', day, metric: 'chats', units: 2 },
    ]);
    expect(await buffer.flush()).toMatchObject({ rows: 2 });

    await buffer.add([
      { entityType: 'LISTING', entityId: 'l1', day, metric: 'impressions', units: 2 },
      { entityType: 'LISTING', entityId: 'l1', day, metric: 'favorites', units: 1 },
      { entityType: 'LISTING', entityId: 'l1', day, metric: 'detailOpens', units: 2 },
    ]);
    await buffer.flush();

    const rows = await prisma.listingDailyStat.findMany({ orderBy: { entityId: 'asc' } });
    expect(
      rows.map((r) => [
        r.entityType,
        r.entityId,
        r.day.toISOString().slice(0, 10),
        r.impressions,
        r.detailOpens,
        r.favorites,
        r.chats,
      ]),
    ).toEqual([
      ['LISTING', 'l1', day, 3, 1, 1, 0],
      ['CAR_SERVICE', 's1', day, 0, 0, 0, 1],
    ]);
  });

  it('adds interests on top of the decayed old weight, caps them, and stores clean searches', async () => {
    const subject = { type: 'DEVICE' as const, id: 'dev-1' };
    const t0 = new Date('2026-12-01T00:00:00.000Z');
    await writer.apply(
      subject,
      [
        { dimension: 'section', key: 'cars', weight: 4 },
        { dimension: 'section', key: 'cars', weight: 4 },
        { dimension: 'brand', key: 'Toyota', weight: 500 },
      ],
      [{ section: 'cars', query: 'camry', filters: { make: 'Toyota' }, at: t0 }],
      t0,
    );
    // 14 days later: 8 halves to 4, then 3 is added.
    const t1 = new Date(t0.getTime() + 14 * 86_400_000);
    await writer.apply(subject, [{ dimension: 'section', key: 'cars', weight: 3 }], [], t1);

    const rows = await prisma.userInterest.findMany({
      where: { subjectId: 'dev-1' },
      orderBy: { dimension: 'asc' },
    });
    expect(rows.map((r) => [r.dimension, r.key, Math.round(r.weight * 1000) / 1000])).toEqual([
      ['brand', 'Toyota', 200],
      ['section', 'cars', 7],
    ]);
    expect(rows.find((r) => r.dimension === 'section')!.updatedAt.toISOString()).toBe(
      t1.toISOString(),
    );
    const searches = await prisma.userSearchEvent.findMany({ where: { subjectId: 'dev-1' } });
    expect(searches.map((s) => [s.section, s.query, s.filters])).toEqual([
      ['cars', 'camry', { make: 'Toyota' }],
    ]);

    await prisma.feedPersonalizationSetting.create({
      data: { subjectType: 'DEVICE', subjectId: 'dev-1', enabled: false },
    });
    expect(
      await writer.apply(subject, [{ dimension: 'section', key: 'buses', weight: 1 }], [], t1),
    ).toBe(0);
    expect(await prisma.userInterest.count({ where: { subjectId: 'dev-1' } })).toBe(2);
  });
});
