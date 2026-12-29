/**
 * Real PostgreSQL check of the shared home feed personal data delete.
 * Runs with npm run test:db against a local PostgreSQL,
 * like the other *.db.spec.ts files. It creates and drops its own database.
 */
import { execSync } from 'child_process';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { deleteFeedPersonalData } from './feed-personal-data';
import { requireLocalDb } from '../test-support/real-services';

const TEST_DB_NAME = 'home_feed_personal_data_test_db';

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

const dbConfig = requireLocalDb(getLocalDbUrls(), 'feed-personal-data.db.spec.ts');

describe('Home feed personal data delete on real PostgreSQL', () => {
  let prisma: PrismaClient;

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
  }, 60000);

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
    const bootstrap = new PrismaClient({ datasources: { db: { url: dbConfig!.baseUrl } } });
    await bootstrap.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${TEST_DB_NAME}" WITH (FORCE);`);
    await bootstrap.$disconnect();
  });

  async function seed() {
    for (const table of [
      'feed_items',
      'feed_seller_stats',
      'feed_personalization_settings',
      'user_search_events',
      'user_interests',
      'feed_device_links',
      'similar_events',
      'listing_view_log',
      'users',
    ]) {
      await prisma.$executeRawUnsafe(`DELETE FROM "${table}"`);
    }
    await prisma.user.createMany({
      data: [
        { id: 'gone', username: 'gone', email: 'gone@example.com' },
        { id: 'other', username: 'other', email: 'other@example.com' },
      ],
    });
    await prisma.feedDeviceLink.create({ data: { deviceId: 'dev-gone', userId: 'gone' } });
    const interest = (subjectType: 'USER' | 'DEVICE', subjectId: string) => ({
      subjectType,
      subjectId,
      dimension: 'section',
      key: 'cars',
      weight: 1,
    });
    await prisma.userInterest.createMany({
      data: [
        interest('USER', 'gone'),
        interest('DEVICE', 'dev-gone'),
        interest('USER', 'other'),
        interest('DEVICE', 'dev-x'),
      ],
    });
    await prisma.userSearchEvent.createMany({
      data: [
        { subjectType: 'USER', subjectId: 'gone', query: 'camry' },
        { subjectType: 'DEVICE', subjectId: 'dev-gone', query: 'hilux' },
        { subjectType: 'USER', subjectId: 'other', query: 'patrol' },
      ],
    });
    await prisma.feedPersonalizationSetting.createMany({
      data: [
        { subjectType: 'USER', subjectId: 'gone', enabled: false },
        { subjectType: 'USER', subjectId: 'other', enabled: false },
      ],
    });
    await prisma.feedSellerStat.create({
      data: { userId: 'gone', conversationsCount: 3, repliedCount: 3 },
    });
    await prisma.feedItem.create({
      data: {
        entityType: 'LISTING',
        entityId: 'l1',
        sellerId: 'gone',
        section: 'cars',
        publishedAt: new Date(),
        cardPayload: { seller: { displayName: 'Gone' } },
      },
    });
    const viewers = ['USER:gone', 'DEVICE:dev-gone', 'USER:other', 'DEVICE:dev-x'];
    await prisma.similarEvent.createMany({
      data: viewers.map((viewerKey) => ({ action: 'OPEN', entityType: 'LISTING', entityId: 'l1', viewerKey, at: new Date() })),
    });
    await prisma.listingViewLog.createMany({
      data: viewers.map((viewerKey) => ({ viewerKey, entityType: 'LISTING', entityId: 'l1', day: new Date() })),
    });
  }

  it('deletes everything of the account and its linked device, and nothing of anyone else', async () => {
    await seed();
    const result = await prisma.$transaction((tx) =>
      deleteFeedPersonalData(tx, 'gone', { wholeAccount: true }),
    );
    expect(result).toEqual({
      interests: 2,
      searchEvents: 2,
      settings: 1,
      deviceLinks: 1,
      sellerStats: 1,
      feedItems: 1,
      similarEvents: 2,
      viewLog: 2,
    });
    expect(await prisma.userInterest.count()).toBe(2);
    expect(await prisma.userSearchEvent.findMany({ select: { subjectId: true } })).toEqual([
      { subjectId: 'other' },
    ]);
    expect(await prisma.feedPersonalizationSetting.count()).toBe(1);
    expect(await prisma.feedItem.count()).toBe(0);
    const theirs = { viewerKey: { in: ['USER:gone', 'DEVICE:dev-gone'] } };
    expect(await prisma.similarEvent.count({ where: theirs })).toBe(0);
    expect(await prisma.listingViewLog.count({ where: theirs })).toBe(0);
    expect(await prisma.similarEvent.count()).toBe(2);
  });

  it('keeps the setting, stats and listings when only personalisation data is cleared', async () => {
    await seed();
    const result = await prisma.$transaction((tx) =>
      deleteFeedPersonalData(tx, 'gone', { wholeAccount: false }),
    );
    expect(result).toMatchObject({
      interests: 2,
      searchEvents: 2,
      settings: 0,
      deviceLinks: 1,
      sellerStats: 0,
      feedItems: 0,
      similarEvents: 2,
      viewLog: 2,
    });
    expect(await prisma.feedPersonalizationSetting.count({ where: { subjectId: 'gone' } })).toBe(1);
    expect(await prisma.feedItem.count()).toBe(1);
  });

  it('deletes nothing when the surrounding transaction rolls back', async () => {
    await seed();
    await expect(
      prisma.$transaction(async (tx) => {
        await deleteFeedPersonalData(tx, 'gone', { wholeAccount: true });
        throw new Error('later step failed');
      }),
    ).rejects.toThrow('later step failed');
    expect(await prisma.userInterest.count()).toBe(4);
    expect(await prisma.feedDeviceLink.count()).toBe(1);
  });

  it('drops the device links when the user row itself is deleted (cascade safety net)', async () => {
    await seed();
    await prisma.feedItem.deleteMany();
    await prisma.user.delete({ where: { id: 'gone' } });
    expect(await prisma.feedDeviceLink.count()).toBe(0);
    expect(await prisma.feedSellerStat.count()).toBe(0);
  });
});
