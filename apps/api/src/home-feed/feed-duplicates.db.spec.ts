/**
 * One ad posted twice, from the listing tables to every list the home shows, on real PostgreSQL.
 * Runs with npm run test:db against a local PostgreSQL, like the other *.db.spec.ts files. It
 * creates and drops its own database.
 */
import { execSync } from 'child_process';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { createTypedMock } from '../../test/helpers/mock-factory';
import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { requireLocalDb } from '../test-support/real-services';
import { FeedCandidatesRepository } from './api/feed-candidates.repository';
import { FeedNewCountService } from './api/feed-new-count.service';
import { FeedProjectionService } from './feed-projection.service';
import { FeedScoreService } from './feed-score.service';

const TEST_DB_NAME = 'home_feed_duplicates_test_db';

function getLocalDbUrls() {
  const parsed = new URL(process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5433/postgres');
  if (parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') return null;
  const at = (database: string) => Object.assign(new URL(parsed.toString()), { pathname: `/${database}` }).toString();
  return { baseUrl: at('postgres'), testDbUrl: at(TEST_DB_NAME) };
}

const dbConfig = requireLocalDb(getLocalDbUrls(), 'feed-duplicates.db.spec.ts');

const NOW = new Date();
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);
const HERE = { latitude: 23.55, longitude: 58.4 };

describe('an ad posted twice, on real PostgreSQL', () => {
  let prisma: PrismaService;
  let projection: FeedProjectionService;
  let scores: FeedScoreService;
  let repo: FeedCandidatesRepository;
  let newCount: FeedNewCountService;
  let governorateId: number;
  let wilayaIds: number[];

  beforeAll(async () => {
    const bootstrap = new PrismaClient({ datasources: { db: { url: dbConfig.baseUrl } } });
    await bootstrap.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${TEST_DB_NAME}" WITH (FORCE);`);
    await bootstrap.$executeRawUnsafe(`CREATE DATABASE "${TEST_DB_NAME}";`);
    await bootstrap.$disconnect();
    execSync('npx prisma db push --skip-generate --accept-data-loss', {
      cwd: path.resolve(__dirname, '..', '..'),
      env: { ...process.env, DATABASE_URL: dbConfig.testDbUrl },
      stdio: 'pipe',
    });
    prisma = createTypedMock<PrismaService>(new PrismaClient({ datasources: { db: { url: dbConfig.testDbUrl } } }));
    // Nothing is cached between two reads.
    const redis = createTypedMock<RedisService>({ isReady: () => false, get: async () => null, set: async () => undefined });
    projection = new FeedProjectionService(prisma);
    scores = new FeedScoreService(prisma, redis);
    repo = new FeedCandidatesRepository(prisma, redis);
    newCount = new FeedNewCountService(prisma, redis);

    const governorate = await prisma.governorate.create({
      data: {
        nameAr: 'مسقط',
        nameEn: 'Muscat',
        wilayas: { create: [{ nameAr: 'بوشر', nameEn: 'Bawshar' }, { nameAr: 'السيب', nameEn: 'Seeb' }] },
      },
      include: { wilayas: true },
    });
    governorateId = governorate.id;
    wilayaIds = governorate.wilayas.map((w) => w.id);
    await prisma.user.create({ data: { id: 'workshop', username: 'workshop' } });
  }, 60000);

  afterAll(async () => {
    await prisma?.$disconnect();
    const bootstrap = new PrismaClient({ datasources: { db: { url: dbConfig.baseUrl } } });
    await bootstrap.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${TEST_DB_NAME}" WITH (FORCE);`);
    await bootstrap.$disconnect();
  });

  const post = async (id: string, createdAt: Date, changes: { description?: string; wilayaId?: number } = {}) => {
    await prisma.carService.create({
      data: {
        id,
        slug: id,
        title: 'غسيل سيارات متنقل',
        description: 'نغسل السيارة عند باب البيت',
        serviceType: 'CLEANING',
        providerType: 'WORKSHOP',
        providerName: 'مغسلة النور',
        priceFrom: '5.00',
        userId: 'workshop',
        governorateId,
        wilayaId: wilayaIds[0],
        ...HERE,
        createdAt,
        ...changes,
      },
    });
    await projection.project(ENTITY_TYPES.CAR_SERVICE, id, NOW);
  };

  beforeEach(async () => {
    await prisma.feedItem.deleteMany();
    await prisma.carService.deleteMany();
    await post('first-post', hoursAgo(20));
    await post('posted-again', hoursAgo(2));
    // The same workshop, title and price, but a buyer reads two other ads.
    await post('other-offer', hoursAgo(3), { description: 'نغسل ونلمّع السيارة عند باب البيت' });
    await post('other-branch', hoursAgo(4), { wilayaId: wilayaIds[1] });
    await scores.scoreAll(NOW);
  });

  const SHOWN = ['other-branch', 'other-offer', 'posted-again'];
  const flagged = async () => {
    const rows = await prisma.feedItem.findMany({ where: { penaltyFlags: { has: 'DUPLICATE' } } });
    return rows.map((r) => r.entityId);
  };

  it('flags the weaker post only, and says how many it flagged on every run', async () => {
    expect(await flagged()).toEqual(['first-post']);
    await expect(scores.scoreAll(NOW)).resolves.toEqual({ scored: 4, duplicates: 1 });
    expect(await flagged()).toEqual(['first-post']);
  });

  it('shows the ad once in every list the home reads', async () => {
    await prisma.listingDailyStat.createMany({
      data: [...SHOWN, 'first-post'].map((entityId) => ({
        entityType: ENTITY_TYPES.CAR_SERVICE,
        entityId,
        day: NOW,
        favorites: 5,
      })),
    });
    const lists = {
      best: await repo.topByScore('ads', null, 50),
      bestInGovernorate: await repo.topByScore('services', governorateId, 50),
      newest: await repo.newest('ads', NOW, 50),
      near: await repo.servicesAround(HERE),
      quickPicks: await repo.quickPicks('ads', NOW, 50),
      withoutRedis: await repo.globalAfter('ads', null, 50, new Set()),
      oldApps: await repo.topByScore('adsAndOperators', null, 50),
    };
    const shown = Object.entries(lists).map(([list, ads]) => [list, ads.map((ad) => ad.entityId).sort()]);
    expect(shown).toEqual(Object.keys(lists).map((list) => [list, SHOWN]));
  });

  it('counts the ad once among the new ones', async () => {
    const { count } = await newCount.count({ scope: 'ads', since: hoursAgo(23).toISOString(), userId: null, now: NOW });
    expect(count).toBe(SHOWN.length);
  });

  it('keeps the weaker post off while its scores are being written', async () => {
    const rows = await prisma.feedItem.findMany();
    await scores.scoreBatch(rows, NOW);
    expect(await flagged()).toEqual(['first-post']);
  });

  it('brings the other post back once the shown one is sold', async () => {
    await prisma.carService.update({ where: { id: 'posted-again' }, data: { status: 'SOLD' } });
    await projection.project(ENTITY_TYPES.CAR_SERVICE, 'posted-again', NOW);
    await expect(scores.scoreAll(NOW)).resolves.toEqual({ scored: 3, duplicates: 0 });
    const shown = await repo.topByScore('ads', null, 50);
    expect(shown.map((ad) => ad.entityId).sort()).toEqual(['first-post', 'other-branch', 'other-offer']);
  });
});
