/**
 * Real PostgreSQL check of the home feed projection.
 * Runs only with RUN_DB_CONCURRENCY_TESTS=1 or a local DATABASE_URL on port 5433,
 * like the other *.db.spec.ts files. It creates and drops its own database.
 */
import { execSync } from 'child_process';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { FeedProjectionService } from './feed-projection.service';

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

const dbConfig = getLocalDbUrls();
const shouldRun =
  (process.env.RUN_DB_CONCURRENCY_TESTS === '1' || process.env.DATABASE_URL?.includes('5433')) &&
  dbConfig !== null;
const describeOrSkip = shouldRun ? describe : describe.skip;

describeOrSkip('Home feed projection on real PostgreSQL', () => {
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
});
