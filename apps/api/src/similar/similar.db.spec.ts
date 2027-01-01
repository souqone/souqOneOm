/**
 * Real PostgreSQL check of the similar ads: the rows are listed through the home's projection, so
 * what reaches a viewer is decided by the same tables and rules as in production.
 * Runs with npm run test:db against a local PostgreSQL, like the other *.db.spec.ts files.
 * It creates and drops its own database.
 */
import { NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { execSync } from 'child_process';
import * as path from 'path';
import { FeedCandidatesRepository } from '../home-feed/api/feed-candidates.repository';
import { FeedCardsService } from '../home-feed/api/feed-cards.service';
import { FeedInterestsWriter } from '../home-feed/events/feed-interests.writer';
import { SimilarLogWriter } from '../home-feed/events/similar-log.writer';
import { FeedProjectionService } from '../home-feed/feed-projection.service';
import { FeedEntityType } from '../home-feed/home-feed.constants';
import { UserBlocksService } from '../moderation/user-blocks.service';
import { OperatorLiveService } from '../operators/operator-live.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { requireLocalDb } from '../test-support/real-services';
import { SimilarStatsService } from './similar-stats.service';
import { SimilarService } from './similar.service';

const TEST_DB_NAME = 'similar_ads_test_db';

function getLocalDbUrls() {
  const rawUrl = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5433/postgres';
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

const dbConfig = requireLocalDb(getLocalDbUrls(), 'similar.db.spec.ts');

/** The cache the rankings are kept in, without a Redis server. */
function memoryRedis() {
  const store = new Map<string, string>();
  return {
    store,
    get: async (key: string) => (store.has(key) ? JSON.parse(store.get(key)!) : null),
    set: async (key: string, value: unknown) => void store.set(key, JSON.stringify(value)),
    getOnlineUserIds: async () => new Set<string>(),
    isReady: () => true,
  };
}

const SELLERS = ['s1', 's2', 's3', 'viewer'];

describe('Similar ads on real PostgreSQL', () => {
  let prisma: PrismaClient;
  let projection: FeedProjectionService;
  let redis: ReturnType<typeof memoryRedis>;
  let service: SimilarService;
  let log: SimilarLogWriter;
  let stats: SimilarStatsService;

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

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(`
      TRUNCATE users, listings, bus_listings, bus_manufacturers, spare_parts, operator_listings,
        feed_items, similar_servings, similar_events, listing_view_log CASCADE`);
    await prisma.user.createMany({
      data: SELLERS.map((id) => ({ id, username: id, email: `${id}@example.com`, phone: `+968900000${SELLERS.indexOf(id)}` })),
    });
    const db = prisma as unknown as PrismaService;
    redis = memoryRedis();
    const cache = redis as unknown as RedisService;
    projection = new FeedProjectionService(db);
    log = new SimilarLogWriter(db, new FeedInterestsWriter(db, cache));
    service = new SimilarService(
      db,
      cache,
      new FeedCardsService(new FeedCandidatesRepository(db, cache), new OperatorLiveService(db, cache)),
      log,
      new UserBlocksService(db),
    );
    stats = new SimilarStatsService(db);
  });

  const project = (entityType: FeedEntityType, id: string) => projection.project(entityType, id);

  async function car(id: string, over: Record<string, unknown> = {}) {
    await prisma.listing.create({
      data: {
        id,
        title: `car ${id}`,
        slug: id,
        description: 'd',
        status: 'ACTIVE',
        sellerId: 's1',
        make: 'Toyota',
        model: 'Camry',
        year: 2020,
        price: 10_000,
        ...over,
      },
    });
    await project('LISTING', id);
  }

  const idsOf = (rows: Record<string, unknown>[]) => rows.map((row) => row.id);

  it('keeps to the deal type, leaves out the ad itself and its reposts, and ranks by likeness', async () => {
    await car('opened');
    await car('corolla', { sellerId: 's2', model: 'Corolla' });
    await car('twin', { sellerId: 's3' });
    await car('patrol', { sellerId: 's2', make: 'Nissan', model: 'Patrol', price: 30_000 });
    await car('rented', { sellerId: 's3', dealType: 'RENTAL', price: 0, dailyPrice: 20 });
    await car('repost', { title: 'car opened' });
    await car('flagged', { sellerId: 's3' });
    await prisma.feedItem.update({
      where: { entityType_entityId: { entityType: 'LISTING', entityId: 'flagged' } },
      data: { penaltyFlags: ['DUPLICATE'] },
    });

    const rows = await service.find('LISTING', 'opened');

    expect(idsOf(rows)).toEqual(['twin', 'corolla', 'patrol']);
    expect(rows.map((row) => row.similarity)).toEqual(['close', 'close', 'close']);
    expect(rows[0]).toMatchObject({ make: 'Toyota', model: 'Camry', price: 10_000, isOwn: false, isFavorite: false });
    expect(rows[0]).not.toHaveProperty('description');
    expect(rows[0].seller).not.toHaveProperty('phone');

    const [serving] = await prisma.similarServing.findMany();
    expect(serving).toMatchObject({ entityType: 'LISTING', entityId: 'opened', version: 'similar-v2' });
    expect(rows.every((row) => row.servingId === serving.id)).toBe(true);
    expect((serving.items as { key: string }[]).map((item) => item.key)).toEqual([
      'LISTING:twin',
      'LISTING:corolla',
      'LISTING:patrol',
    ]);
  });

  it('writes the deal type the pool is read by', async () => {
    await car('opened', { dealType: 'WANTED' });

    const row = await prisma.feedItem.findFirstOrThrow({ where: { entityId: 'opened' } });
    expect(row.dealType).toBe('WANTED');
  });

  it('offers a viewer neither their own ads nor a blocked account, from the ranking everyone shares', async () => {
    await car('opened');
    await car('mine', { sellerId: 'viewer' });
    await car('blocked', { sellerId: 's2' });
    await car('other', { sellerId: 's3', model: 'Corolla' });
    await prisma.userBlock.create({ data: { blockerId: 'viewer', blockedId: 's2' } });

    expect(idsOf(await service.find('LISTING', 'opened', 8, { sub: 'viewer' }))).toEqual(['other']);
    expect(idsOf(await service.find('LISTING', 'opened'))).toEqual(expect.arrayContaining(['mine', 'blocked', 'other']));
    expect(await prisma.similarServing.count()).toBe(1);
  });

  it('drops an ad that is sold while the ranking is still cached', async () => {
    await car('opened');
    await car('leaving', { sellerId: 's2' });
    await car('staying', { sellerId: 's3', model: 'Corolla' });
    expect(idsOf(await service.find('LISTING', 'opened'))).toEqual(['leaving', 'staying']);

    await prisma.listing.update({ where: { id: 'leaving' }, data: { status: 'SOLD' } });

    expect(idsOf(await service.find('LISTING', 'opened'))).toEqual(['staying']);
  });

  it('takes two ads of one seller while others can fill the row, and keeps to the limit', async () => {
    await car('opened', { sellerId: 's3' });
    // Alike in all but age, so the newer comes first.
    for (const id of ['older', 'middle', 'newer']) await car(id);
    await car('corolla', { sellerId: 's2', model: 'Corolla' });

    expect(idsOf(await service.find('LISTING', 'opened', 3))).toEqual(['newer', 'middle', 'corolla']);
    expect(idsOf(await service.find('LISTING', 'opened', 4))).toEqual(['newer', 'middle', 'older', 'corolla']);
  });

  it.each(['SOLD', 'RENTED'] as const)('still offers similar ads under a %s ad', async (status) => {
    await car('opened', { status });
    await car('other', { sellerId: 's2' });

    expect(idsOf(await service.find('LISTING', 'opened'))).toEqual(['other']);
  });

  it.each([
    ['a draft', { status: 'DRAFT' }],
    ['hidden by its owner', { hiddenByOwnerStatus: true }],
    ['hidden by moderation', { hiddenByModeration: true }],
  ])('answers 404 under an ad that is %s, even once ranked, and shows it to its owner', async (_name, hidden) => {
    await car('opened');
    await car('other', { sellerId: 's2' });
    await service.find('LISTING', 'opened');
    await prisma.listing.update({ where: { id: 'opened' }, data: hidden as object });

    await expect(service.find('LISTING', 'opened')).rejects.toThrow(NotFoundException);
    await expect(service.find('LISTING', 'opened', 8, { sub: 's2' })).rejects.toThrow(NotFoundException);
    expect(idsOf(await service.find('LISTING', 'opened', 8, { sub: 's1' }))).toEqual(['other']);
  });

  it('answers 404 under an ad that does not exist', async () => {
    await expect(service.find('LISTING', 'nothing')).rejects.toThrow(NotFoundException);
  });

  async function part(id: string, over: Record<string, unknown> = {}) {
    await prisma.sparePart.create({
      data: {
        id,
        title: `part ${id}`,
        slug: id,
        description: 'd',
        status: 'ACTIVE',
        sellerId: 's2',
        partCategory: 'BRAKES',
        compatibleMakes: ['Toyota'],
        price: 20,
        ...over,
      },
    });
    await project('SPARE_PART', id);
  }

  it('fills a short row of parts from other categories, after the close ones and marked related', async () => {
    await part('opened', { sellerId: 's1' });
    await part('battery', { partCategory: 'ELECTRICAL' });
    await part('pads', { sellerId: 's3', compatibleMakes: ['Nissan'] });

    const rows = await service.find('SPARE_PART', 'opened');

    expect(rows.map((row) => [row.id, row.similarity])).toEqual([
      ['pads', 'close'],
      ['battery', 'related'],
    ]);
  });

  it('answers 404 under a deleted part', async () => {
    await part('opened', { deletedAt: new Date() });

    await expect(service.find('SPARE_PART', 'opened')).rejects.toThrow(NotFoundException);
  });

  async function bus(id: string, over: Record<string, unknown> = {}) {
    await prisma.busListing.create({
      data: {
        id,
        title: `bus ${id}`,
        slug: id,
        description: 'd',
        status: 'ACTIVE',
        userId: 's2',
        busType: 'COASTER',
        make: 'Higer',
        model: 'KLQ',
        year: 2020,
        capacity: 30,
        price: 10_000,
        ...over,
      },
    });
    await project('BUS_LISTING', id);
  }

  it('finds the buses of a maker under either of its names, without their contracts', async () => {
    await prisma.busManufacturer.create({ data: { id: 'higer', name: 'Higer', nameAr: 'هايجر', country: 'China' } });
    await bus('opened', { userId: 's1', make: 'هايجر' });
    await bus('english', { hasContract: true, contractClient: 'Secret', contractMonthly: 500 });
    await bus('other-make', { userId: 's3', make: 'Golden Dragon' });

    const rows = await service.find('BUS_LISTING', 'opened');

    expect(idsOf(rows)).toEqual(['english', 'other-make']);
    expect(rows[0]).not.toHaveProperty('contractClient');
    expect(rows[0]).not.toHaveProperty('contractMonthly');
  });

  it('offers no operator who is not taking work', async () => {
    await prisma.governorate.upsert({ where: { id: 1 }, update: {}, create: { id: 1, nameAr: 'مسقط', nameEn: 'Muscat' } });
    await prisma.wilaya.upsert({ where: { id: 1 }, update: {}, create: { id: 1, governorateId: 1, nameAr: 'مطرح', nameEn: 'Mutrah' } });
    const operator = async (id: string, userId: string, isAvailableForWork: boolean) => {
      await prisma.operatorListing.create({
        data: {
          id,
          title: id,
          slug: id,
          description: 'd',
          status: 'ACTIVE',
          userId,
          operatorType: 'DRIVER',
          equipmentTypes: ['CRANE'],
          governorateId: 1,
          wilayaId: 1,
          isAvailableForWork,
        },
      });
      await project('OPERATOR_LISTING', id);
    };
    await operator('opened', 's1', true);
    await operator('busy', 's2', false);
    await operator('free', 's3', true);

    expect(idsOf(await service.find('OPERATOR_LISTING', 'opened'))).toEqual(['free']);
  });

  it('joins an open in a similar row to the favourite or chat that followed it', async () => {
    await car('opened');
    await car('twin', { sellerId: 's2' });
    await car('corolla', { sellerId: 's3', model: 'Corolla' });
    const rows = await service.find('LISTING', 'opened');
    const servingId = rows[0].servingId as string;
    const now = new Date();
    const at = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * 3_600_000);
    const seen = (entityId: string, position: number, hoursAgo: number) => ({
      entityType: 'LISTING' as const,
      entityId,
      at: at(hoursAgo),
      similar: { servingId, position },
    });
    // A guest device that signs in afterwards, and favourites one of the two it opened.
    await prisma.feedDeviceLink.create({ data: { deviceId: 'device-1', userId: 'viewer' } });
    await log.recordViews(
      { type: 'DEVICE', id: 'device-1' },
      { shown: [seen('twin', 0, 30), seen('corolla', 1, 30)], opened: [seen('twin', 0, 30), seen('corolla', 1, 30)] },
    );
    await log.recordContact('viewer', 'LISTING', 'twin', at(29));
    // Too late to be that open's doing.
    await log.recordContact('viewer', 'LISTING', 'corolla', at(1));

    const result = await stats.read(4, now);

    expect(result.positions.map(({ position, shown, opened, contacted }) => ({ position, shown, opened, contacted }))).toEqual([
      { position: 0, shown: 1, opened: 1, contacted: 1 },
      { position: 1, shown: 1, opened: 1, contacted: 0 },
    ]);
    expect(result.servings).toEqual([expect.objectContaining({ section: 'cars', version: 'similar-v2', servings: 1, empty: 0, short: 1 })]);
    expect(result.nextStages).toMatchObject({ impressions: 2, opens: 2, viewers: [{ section: 'cars', median: 1 }] });
  });

  it('records nothing and answers the same when the serving cannot be written', async () => {
    await car('opened');
    await car('twin', { sellerId: 's2' });
    await prisma.$executeRawUnsafe('ALTER TABLE similar_servings RENAME TO similar_servings_away');
    try {
      expect(idsOf(await service.find('LISTING', 'opened'))).toEqual(['twin']);
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE similar_servings_away RENAME TO similar_servings');
    }
  });
});
