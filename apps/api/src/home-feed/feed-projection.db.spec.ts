/**
 * Real PostgreSQL check of the home feed projection.
 * Runs with npm run test:db against a local PostgreSQL,
 * like the other *.db.spec.ts files. It creates and drops its own database.
 */
import { execSync } from 'child_process';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import type { Queue } from 'bull';
import { PrismaService } from '../prisma/prisma.service';
import { FeedProjectionService } from './feed-projection.service';
import { FeedDriftCheckService } from './feed-drift-check.service';
import { EntityRef, FeedCandidatesRepository } from './api/feed-candidates.repository';
import { createMockPrisma, createTypedMock } from '../../test/helpers/mock-factory';
import { RedisService } from '../redis/redis.service';
import { requireLocalDb } from '../test-support/real-services';

const TEST_DB_NAME = 'home_feed_projection_test_db';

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

const dbConfig = requireLocalDb(getLocalDbUrls(), 'feed-projection.db.spec.ts');

describe('Home feed projection on real PostgreSQL', () => {
  let prisma: PrismaClient;
  let service: FeedProjectionService;
  const USER_ID = 'feed-db-user-1';
  const LISTING_ID = 'feed-db-listing-1';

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
    service = new FeedProjectionService(prisma as unknown as PrismaService);

    await prisma.user.create({
      data: {
        id: USER_ID,
        username: 'feed-db-user',
        email: 'feed-db-user@example.com',
        role: 'USER',
      },
    });
    await prisma.listing.create({
      data: {
        id: LISTING_ID,
        title: 'Toyota Camry 2020',
        slug: 'feed-db-listing-1',
        description:
          'A clean car with full service history kept at the agency, one owner, no accidents at all.',
        make: 'Toyota',
        model: 'Camry',
        year: 2020,
        price: '5500.00',
        status: 'ACTIVE',
        sellerId: USER_ID,
        images: {
          create: [
            { url: 'https://res.cloudinary.com/demo/image/upload/v1/a.jpg', order: 0 },
            { url: 'https://res.cloudinary.com/demo/image/upload/v1/b.jpg', order: 1 },
          ],
        },
      },
    });
  }, 60000);

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
    const bootstrap = new PrismaClient({ datasources: { db: { url: dbConfig!.baseUrl } } });
    await bootstrap.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${TEST_DB_NAME}" WITH (FORCE);`);
    await bootstrap.$disconnect();
  });

  const row = () =>
    prisma.feedItem.findUnique({
      where: { entityType_entityId: { entityType: 'LISTING', entityId: LISTING_ID } },
    });

  it('writes a visible row with a card that has one image and no description', async () => {
    await expect(service.project('LISTING', LISTING_ID)).resolves.toBe('upserted-visible');
    const item = await row();
    expect(item).toMatchObject({
      section: 'cars',
      sellerId: USER_ID,
      subKey: 'Toyota',
      imageCount: 2,
      isVisible: true,
    });
    expect(Number(item!.price)).toBe(5500);
    const card = item!.cardPayload as Record<string, unknown>;
    expect(card).not.toHaveProperty('description');
    expect((card.images as unknown[]).length).toBe(1);
    expect(card.price).toBe(5500);
  });

  it('keeps a stored trust score when the listing is projected again', async () => {
    await prisma.feedItem.update({
      where: { entityType_entityId: { entityType: 'LISTING', entityId: LISTING_ID } },
      data: { trustScore: 0.9 },
    });
    await service.project('LISTING', LISTING_ID);
    expect((await row())!.trustScore).toBe(0.9);
  });

  it('hides the row when the owner is suspended and shows it again when restored', async () => {
    await prisma.user.update({ where: { id: USER_ID }, data: { status: 'SUSPENDED' } });
    await expect(service.project('LISTING', LISTING_ID)).resolves.toBe('upserted-hidden');
    expect((await row())!.isVisible).toBe(false);

    await prisma.user.update({ where: { id: USER_ID }, data: { status: 'ACTIVE' } });
    await expect(service.project('LISTING', LISTING_ID)).resolves.toBe('upserted-visible');
  });

  it('hides the row when the listing is sold, and removes it when the listing is deleted', async () => {
    await prisma.listing.update({ where: { id: LISTING_ID }, data: { status: 'SOLD' } });
    await expect(service.project('LISTING', LISTING_ID)).resolves.toBe('upserted-hidden');

    await prisma.listing.delete({ where: { id: LISTING_ID } });
    await expect(service.project('LISTING', LISTING_ID)).resolves.toBe('removed');
    expect(await row()).toBeNull();
  });

  it('keeps an unavailable operator out of the feed until it is available again', async () => {
    const database = createMockPrisma<PrismaService>({
      operatorListing: prisma.operatorListing,
      feedItem: prisma.feedItem,
    });
    const redis = createTypedMock<RedisService>();
    const repository = new FeedCandidatesRepository(database, redis);
    const drift = new FeedDriftCheckService(database, redis, createTypedMock<Queue>());
    const governorate = await prisma.governorate.create({
      data: {
        nameAr: 'مسقط',
        nameEn: 'Muscat',
        wilayas: { create: { nameAr: 'السيب', nameEn: 'Seeb' } },
      },
      include: { wilayas: true },
    });
    const operator = await prisma.operatorListing.create({
      data: {
        title: 'Excavator operator',
        slug: 'feed-db-operator-1',
        description: 'Operator used by the availability projection test',
        operatorType: 'OPERATOR',
        userId: USER_ID,
        governorateId: governorate.id,
        wilayaId: governorate.wilayas[0].id,
      },
    });
    const ref: EntityRef = { entityType: 'OPERATOR_LISTING', entityId: operator.id };
    const project = () => service.project('OPERATOR_LISTING', operator.id);
    const feedCard = async () => {
      const item = await prisma.feedItem.findUniqueOrThrow({
        where: { entityType_entityId: ref },
      });
      return item.cardPayload;
    };
    const setAvailable = (isAvailableForWork: boolean) =>
      prisma.operatorListing.update({ where: { id: operator.id }, data: { isAvailableForWork } });

    await expect(project()).resolves.toBe('upserted-visible');

    await setAvailable(false);
    // Before the projection runs, the live checks already refuse the stale feed row.
    await expect(repository.visibleNow([ref])).resolves.toEqual(new Set());
    await expect(drift.visibleSourceIds('OPERATOR_LISTING')).resolves.toEqual(new Set());
    await expect(project()).resolves.toBe('upserted-hidden');
    await expect(feedCard()).resolves.toMatchObject({ isAvailableForWork: false });

    await setAvailable(true);
    await expect(project()).resolves.toBe('upserted-visible');
    await expect(repository.visibleNow([ref])).resolves.toEqual(
      new Set([`OPERATOR_LISTING:${operator.id}`]),
    );
    await expect(drift.visibleSourceIds('OPERATOR_LISTING')).resolves.toEqual(new Set([operator.id]));
    await expect(feedCard()).resolves.toMatchObject({ isAvailableForWork: true });
  });
});
