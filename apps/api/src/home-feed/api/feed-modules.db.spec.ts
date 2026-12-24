/**
 * The home's module reads on real PostgreSQL. Runs with npm run test:db against a local
 * PostgreSQL, like the other *.db.spec.ts files. It creates and drops its own database.
 */
import { execSync } from 'child_process';
import * as path from 'path';
import { Prisma, PrismaClient } from '@prisma/client';
import { feedAd, HOME_NOW } from '../../../test/helpers/home-feed-ads';
import { IN_MUSCAT, moduleIds, several } from '../../../test/helpers/home-feed-world';
import { createTypedMock } from '../../../test/helpers/mock-factory';
import { ENTITY_TYPES } from '../../common/constants/entity-types.constants';
import { OperatorLiveService } from '../../operators/operator-live.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { requireLocalDb } from '../../test-support/real-services';
import { FeedProjectionService } from '../feed-projection.service';
import { EMPTY_PROFILE } from '../ranking/feed-personalization';
import { GeoPoint } from '../../locations/geo-point';
import { FeedCandidatesRepository } from './feed-candidates.repository';
import { FeedCardsService } from './feed-cards.service';
import { FeedModulesService } from './feed-modules.service';
import { HomeViewer } from './feed-viewer';

const TEST_DB_NAME = 'home_feed_modules_test_db';

function getLocalDbUrls() {
  const parsed = new URL(process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5433/postgres');
  if (parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') return null;
  const at = (database: string) => Object.assign(new URL(parsed.toString()), { pathname: `/${database}` }).toString();
  return { baseUrl: at('postgres'), testDbUrl: at(TEST_DB_NAME) };
}

const dbConfig = requireLocalDb(getLocalDbUrls(), 'feed-modules.db.spec.ts');

const GUEST: HomeViewer = {
  userId: null,
  session: { kind: 'anonymous' },
  subject: null,
  hiddenSellers: new Set(),
  legacy: false,
};
const KM_PER_DEGREE_OF_LATITUDE = 111.195;

describe('home modules on real PostgreSQL', () => {
  let prisma: PrismaService;
  let modules: FeedModulesService;
  let repo: FeedCandidatesRepository;
  let online: Set<string>;

  beforeAll(async () => {
    const bootstrap = new PrismaClient({ datasources: { db: { url: dbConfig.baseUrl } } });
    await bootstrap.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${TEST_DB_NAME}" WITH (FORCE);`);
    await bootstrap.$executeRawUnsafe(`CREATE DATABASE "${TEST_DB_NAME}";`);
    await bootstrap.$disconnect();
    execSync('npx prisma db push --skip-generate --accept-data-loss', {
      cwd: path.resolve(__dirname, '..', '..', '..'),
      env: { ...process.env, DATABASE_URL: dbConfig.testDbUrl },
      stdio: 'pipe',
    });
    prisma = createTypedMock<PrismaService>(new PrismaClient({ datasources: { db: { url: dbConfig.testDbUrl } } }));
  }, 60000);

  afterAll(async () => {
    await prisma?.$disconnect();
    const bootstrap = new PrismaClient({ datasources: { db: { url: dbConfig.baseUrl } } });
    await bootstrap.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${TEST_DB_NAME}" WITH (FORCE);`);
    await bootstrap.$disconnect();
  });

  beforeEach(async () => {
    await prisma.feedItem.deleteMany();
    online = new Set();
    // Nothing is cached between two reads.
    const redis = createTypedMock<RedisService>({
      get: async () => null,
      set: async () => undefined,
      getOnlineUserIds: async (ids) => new Set(ids.filter((id) => online.has(id))),
    });
    repo = new FeedCandidatesRepository(prisma, redis);
    const operatorLive = new OperatorLiveService(prisma, redis);
    modules = new FeedModulesService(repo, new FeedCardsService(repo, operatorLive), operatorLive);
  });

  const pick = (point: GeoPoint | null) =>
    modules.pick({ tab: 'all', location: { ...IN_MUSCAT, point }, profile: EMPTY_PROFILE, viewer: GUEST, now: HOME_NOW });

  /** A visible service, `km` straight north of a point. */
  const serviceNorthOf = (point: GeoPoint, n: number, km: number, baseScore: number): Prisma.FeedItemCreateManyInput => {
    const { candidate, card } = feedAd(ENTITY_TYPES.CAR_SERVICE, n, {
      latitude: point.latitude + km / KM_PER_DEGREE_OF_LATITUDE,
      longitude: point.longitude,
      baseScore,
    });
    const { key: _key, freshSlotEligible: _fresh, ...columns } = candidate;
    return { ...columns, isVisible: true, cardPayload: JSON.parse(JSON.stringify(card)) };
  };

  it('finds the nearest services even when 180 further ones score higher', async () => {
    const viewer = { latitude: 23.55, longitude: 58.4 };
    await prisma.feedItem.createMany({
      data: [
        ...several(180, (n) => serviceNorthOf(viewer, n, 10 + n / 20, 0.9)),
        ...several(10, (n) => serviceNorthOf(viewer, 200 + n, n / 10, 0.1)),
      ],
    });
    const picked = await pick(viewer);
    expect(picked?.nearbyServices.map((c) => c.entityId)).toEqual(several(10, (n) => `services-${200 + n}`));
  });

  // The cell a viewer shares is 0.1 degrees wide: these two stand at its opposite edges.
  it.each([23.451, 23.549])('reaches 25 km and no further, for a viewer at latitude %d', async (latitude) => {
    const viewer = { latitude, longitude: 58.4 };
    await prisma.feedItem.createMany({
      data: [
        serviceNorthOf(viewer, 1, 24.9, 0.5),
        serviceNorthOf(viewer, 2, -24.9, 0.5),
        { ...serviceNorthOf(viewer, 3, 25.1, 0.5), governorateId: 9 },
      ],
    });
    const picked = await pick(viewer);
    expect(picked?.nearbyServices.map((c) => c.entityId).sort()).toEqual(['services-1', 'services-2']);
  });

  it('reads the whole page of the home without Redis from sellers the viewer may see', async () => {
    const at = { latitude: 23.55, longitude: 58.4 };
    const adOf = (sellerId: string, n: number, baseScore: number) => ({ ...serviceNorthOf(at, n, 1, baseScore), sellerId });
    await prisma.feedItem.createMany({
      data: [
        ...several(3, (n) => adOf('the-viewer', n, 0.9)),
        ...several(3, (n) => adOf('someone-blocked', 10 + n, 0.8)),
        ...several(4, (n) => adOf('someone-else', 20 + n, 0.7 - n / 100)),
      ],
    });
    const hidden = new Set(['the-viewer', 'someone-blocked']);
    const idsAfter = async (after: { score: number; key: string } | null, hiddenSellers: ReadonlySet<string>) =>
      (await repo.globalAfter('ads', after, 3, hiddenSellers)).map((c) => c.entityId);

    expect(await idsAfter(null, new Set())).toEqual(several(3, (n) => `services-${n}`));
    expect(await idsAfter(null, hidden)).toEqual(['services-21', 'services-22', 'services-23']);
    const last = (await repo.globalAfter('ads', null, 3, hidden))[2];
    expect(await idsAfter({ score: last.baseScore, key: last.key }, hidden)).toEqual(['services-24']);
  });

  it('shows only operators who are available for work, with their owner’s rating and presence', async () => {
    const governorate = await prisma.governorate.create({
      data: { nameAr: 'مسقط', nameEn: 'Muscat', wilayas: { create: { nameAr: 'بوشر', nameEn: 'Bawshar' } } },
      include: { wilayas: true },
    });
    const projection = new FeedProjectionService(prisma);
    const addOperator = async (id: string, isAvailableForWork: boolean) => {
      await prisma.user.create({ data: { id: `owner-${id}`, username: id, averageRating: 4.8, reviewCount: 12 } });
      await prisma.operatorListing.create({
        data: {
          id,
          slug: id,
          title: 'سائق معدات ثقيلة',
          description: 'وصف',
          operatorType: 'OPERATOR',
          isAvailableForWork,
          userId: `owner-${id}`,
          governorateId: governorate.id,
          wilayaId: governorate.wilayas[0].id,
        },
      });
      await projection.project(ENTITY_TYPES.OPERATOR_LISTING, id);
      online.add(`owner-${id}`);
    };
    await addOperator('available', true);
    await addOperator('busy', false);

    const picked = await pick(null);
    const rendered = picked && (await modules.render(picked, GUEST));

    expect(moduleIds(rendered).operators).toEqual(['available']);
    expect(rendered?.operators[0].card).toMatchObject({ isOnline: true, averageRating: 4.8, reviewCount: 12 });
    expect(rendered?.operatorsOnline).toBe(1);
    // An operator is never an ad, so it cannot fill the quick picks.
    expect(moduleIds(rendered).quickPicks).toEqual([]);
  });
});
