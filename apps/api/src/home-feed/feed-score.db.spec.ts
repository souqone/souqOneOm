/**
 * Real PostgreSQL check of the score job and the seller reply stats, which
 * use raw SQL. Runs only with RUN_DB_CONCURRENCY_TESTS=1 or a local
 * DATABASE_URL on port 5433, like the other *.db.spec.ts files.
 */
import { execSync } from 'child_process';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { FeedProjectionService } from './feed-projection.service';
import { FeedScoreService } from './feed-score.service';
import { FeedSellerStatsService } from './feed-seller-stats.service';
import { popularityScore, sellerTrustScore } from './feed-scoring';

const TEST_DB_NAME = 'home_feed_score_test_db';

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

const NOW = new Date();
const daysAgo = (d: number, minutes = 0) =>
  new Date(NOW.getTime() - d * 86_400_000 + minutes * 60_000);

describeOrSkip('Home feed score job on real PostgreSQL', () => {
  let prisma: PrismaClient;
  let projection: FeedProjectionService;
  let scores: FeedScoreService;
  let sellerStats: FeedSellerStatsService;

  const item = (entityId: string) =>
    prisma.feedItem.findUniqueOrThrow({
      where: { entityType_entityId: { entityType: 'LISTING', entityId } },
    });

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
    const redis = { isReady: () => false } as unknown as RedisService;
    projection = new FeedProjectionService(p);
    scores = new FeedScoreService(p, redis);
    sellerStats = new FeedSellerStatsService(p, redis);

    // Seller A: verified, good reviews, answers chats. Seller B: new, never answers. U: a buyer.
    await prisma.user.createMany({
      data: [
        {
          id: 'seller-a',
          username: 'seller-a',
          email: 'seller-a@example.com',
          isVerified: true,
          phoneVerifiedAt: daysAgo(100),
          averageRating: 4.8,
          reviewCount: 10,
        },
        { id: 'seller-b', username: 'seller-b', email: 'seller-b@example.com' },
        { id: 'buyer-u', username: 'buyer-u', email: 'buyer-u@example.com' },
      ],
    });
    const car = (id: string, sellerId: string, title: string, price: string, createdAt: Date) => ({
      id,
      slug: id,
      title,
      description: 'Clean car with full agency service history, one owner and no accidents at all.',
      make: 'Toyota',
      model: 'Camry',
      year: 2020,
      price,
      status: 'ACTIVE' as const,
      sellerId,
      createdAt,
    });
    await prisma.listing.createMany({
      data: [
        car('l1', 'seller-a', 'Camry 2020', '5500.00', daysAgo(1)),
        car('l2', 'seller-b', 'Old Corolla', '2000.00', daysAgo(90)),
        car('l3', 'seller-b', 'Land Cruiser', '9000.00', daysAgo(3)),
        car('l4', 'seller-b', 'land  cruiser ', '9000.00', daysAgo(2)),
      ],
    });

    // l1: the buyer saved it, chatted, A answered after 30 minutes; one open report.
    await prisma.favorite.create({
      data: { userId: 'buyer-u', entityType: 'LISTING', entityId: 'l1', listingId: 'l1' },
    });
    await prisma.conversation.create({
      data: {
        id: 'c1',
        entityType: 'LISTING',
        entityId: 'l1',
        listingId: 'l1',
        participants: { create: [{ userId: 'buyer-u' }, { userId: 'seller-a' }] },
        messages: {
          create: [
            { senderId: 'buyer-u', content: 'Is it available?', createdAt: daysAgo(5) },
            { senderId: 'seller-a', content: 'Yes', createdAt: daysAgo(5, 30) },
          ],
        },
      },
    });
    await prisma.report.create({
      data: {
        reporterId: 'buyer-u',
        targetType: 'LISTING',
        targetId: 'l1',
        targetModel: 'listing',
        targetOwnerId: 'seller-a',
        reason: 'SCAM',
      },
    });
    // l3: the buyer asked 4 days ago, B never answered.
    await prisma.conversation.create({
      data: {
        id: 'c2',
        entityType: 'LISTING',
        entityId: 'l3',
        listingId: 'l3',
        participants: { create: [{ userId: 'buyer-u' }, { userId: 'seller-b' }] },
        messages: { create: [{ senderId: 'buyer-u', content: 'Price?', createdAt: daysAgo(4) }] },
      },
    });

    for (const id of ['l1', 'l2', 'l3', 'l4']) await projection.project('LISTING', id, NOW);
  }, 60000);

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
    const bootstrap = new PrismaClient({ datasources: { db: { url: dbConfig!.baseUrl } } });
    await bootstrap.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${TEST_DB_NAME}" WITH (FORCE);`);
    await bootstrap.$disconnect();
  });

  it('works out reply stats per seller from the messages', async () => {
    await expect(sellerStats.recompute(NOW)).resolves.toEqual({ sellers: 2, removed: 0 });
    const a = await prisma.feedSellerStat.findUniqueOrThrow({ where: { userId: 'seller-a' } });
    expect(a).toMatchObject({ conversationsCount: 1, repliedCount: 1, replyRate: 1 });
    expect(a.medianReplyMinutes).toBeCloseTo(30, 3);
    const b = await prisma.feedSellerStat.findUniqueOrThrow({ where: { userId: 'seller-b' } });
    expect(b).toMatchObject({
      conversationsCount: 1,
      repliedCount: 0,
      replyRate: 0,
      medianReplyMinutes: null,
    });
  });

  it('scores every visible row and sets the penalties', async () => {
    await expect(scores.scoreAll(NOW)).resolves.toEqual({ scored: 4, duplicates: 1 });

    const l1 = await item('l1');
    expect(l1.penaltyFlags).toEqual(['OPEN_REPORT']);
    expect(l1.trustScore).toBe(
      sellerTrustScore({
        isVerified: true,
        phoneVerified: true,
        averageRating: 4.8,
        reviewCount: 10,
        conversationsCount: 1,
        replyRate: 1,
        medianReplyMinutes: 30,
      }),
    );
    expect(l1.popularityScore).toBe(
      popularityScore({ favorites: 1, chats: 1, detailOpens: 0, impressions: 0, viewCount: 0 }),
    );
    expect(l1.scoredAt).not.toBeNull();

    const l2 = await item('l2');
    expect(l2.penaltyFlags.sort()).toEqual(['NO_REPLY', 'STALE']);
    expect(l2.trustScore).toBe(0.5);

    const dupes = [await item('l3'), await item('l4')];
    expect(dupes.every((d) => d.penaltyFlags.includes('NO_REPLY'))).toBe(true);
    expect(dupes.filter((d) => d.penaltyFlags.includes('DUPLICATE'))).toHaveLength(1);
  });

  it('gives the same flags when run again', async () => {
    await expect(scores.scoreAll(NOW)).resolves.toEqual({ scored: 4, duplicates: 1 });
    const flags = await Promise.all(
      ['l1', 'l2', 'l3', 'l4'].map(async (id) => (await item(id)).penaltyFlags),
    );
    expect(flags.flat().filter((f) => f === 'DUPLICATE')).toHaveLength(1);
  });

  it('drops NO_REPLY once the seller answers, and leaves hidden rows alone', async () => {
    await prisma.message.create({
      data: {
        conversationId: 'c2',
        senderId: 'seller-b',
        content: '9000',
        createdAt: daysAgo(0, -5),
      },
    });
    await prisma.listing.update({ where: { id: 'l2' }, data: { status: 'SOLD' } });
    await projection.project('LISTING', 'l2', NOW);
    const before = await item('l2');

    await expect(scores.scoreAll(NOW)).resolves.toMatchObject({ scored: 3 });
    expect((await item('l3')).penaltyFlags).not.toContain('NO_REPLY');
    expect(await item('l2')).toEqual(before);
  });

  it('removes stats for sellers who no longer have a visible listing', async () => {
    await prisma.listing.updateMany({ where: { sellerId: 'seller-b' }, data: { status: 'SOLD' } });
    for (const id of ['l3', 'l4']) await projection.project('LISTING', id, NOW);
    await expect(sellerStats.recompute(new Date(NOW.getTime() + 1000))).resolves.toEqual({
      sellers: 1,
      removed: 1,
    });
    expect(await prisma.feedSellerStat.findUnique({ where: { userId: 'seller-b' } })).toBeNull();
  });
});
