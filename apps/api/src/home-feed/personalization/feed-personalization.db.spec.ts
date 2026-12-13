/**
 * Real PostgreSQL check of the personalization switch, the clear button and
 * the device merge at sign-in (contract sections 3 and 8). Runs only with
 * RUN_DB_CONCURRENCY_TESTS=1 or a local DATABASE_URL on port 5433.
 */
import { execSync } from 'child_process';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { fakeRedisService } from '../events/__tests__/fake-redis';
import { FeedDeviceMergeService } from './feed-device-merge.service';
import { FeedPersonalizationService } from './feed-personalization.service';

const TEST_DB_NAME = 'home_feed_personalization_test_db';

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

const T0 = new Date('2026-12-01T00:00:00.000Z');
const T14 = new Date(T0.getTime() + 14 * 86_400_000);
const DEV_A = '3f1c2b9a-5d4e-4f6a-9b8c-7d6e5f4a3b2c';
const DEV_B = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

describeOrSkip('Home personalization and device merge on real PostgreSQL', () => {
  let prisma: PrismaClient;
  let merge: FeedDeviceMergeService;
  let personalization: FeedPersonalizationService;

  const weights = async (subjectType: 'USER' | 'DEVICE', subjectId: string) =>
    Object.fromEntries(
      (await prisma.userInterest.findMany({ where: { subjectType, subjectId } })).map((r) => [
        `${r.dimension}=${r.key}`,
        Math.round(r.weight * 1000) / 1000,
      ]),
    );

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
    const p = prisma as unknown as PrismaService;
    // Redis down: the merge must still run once, from the database alone.
    const redis = fakeRedisService(undefined, false) as unknown as RedisService;
    merge = new FeedDeviceMergeService(p, redis);
    personalization = new FeedPersonalizationService(p, redis);
    await prisma.user.createMany({
      data: [
        { id: 'u1', username: 'u1', email: 'u1@example.com' },
        { id: 'u2', username: 'u2', email: 'u2@example.com' },
      ],
    });
  }, 120_000);

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    await prisma.userInterest.deleteMany();
    await prisma.userSearchEvent.deleteMany();
    await prisma.feedDeviceLink.deleteMany();
    await prisma.feedPersonalizationSetting.deleteMany();
  });

  it("merges a guest device's interests into the account once, decayed and added", async () => {
    await prisma.userInterest.createMany({
      data: [
        {
          subjectType: 'DEVICE',
          subjectId: DEV_A,
          dimension: 'section',
          key: 'cars',
          weight: 8,
          updatedAt: T0,
        },
        {
          subjectType: 'DEVICE',
          subjectId: DEV_A,
          dimension: 'brand',
          key: 'Toyota',
          weight: 4,
          updatedAt: T0,
        },
        {
          subjectType: 'USER',
          subjectId: 'u1',
          dimension: 'section',
          key: 'cars',
          weight: 2,
          updatedAt: T14,
        },
      ],
    });
    expect(await merge.mergeIfNeeded('u1', DEV_A, T14)).toBe('merged');
    // 14 days halve the device's weights: cars 8 -> 4 plus the account's 2; Toyota 4 -> 2.
    expect(await weights('USER', 'u1')).toEqual({ 'section=cars': 6, 'brand=Toyota': 2 });
    expect(await merge.mergeIfNeeded('u1', DEV_A, T14)).toBe('already');
    expect(await weights('USER', 'u1')).toEqual({ 'section=cars': 6, 'brand=Toyota': 2 });
    expect(await prisma.feedDeviceLink.count({ where: { deviceId: DEV_A, userId: 'u1' } })).toBe(1);
  });

  it('runs once when two requests arrive together', async () => {
    await prisma.userInterest.create({
      data: {
        subjectType: 'DEVICE',
        subjectId: DEV_A,
        dimension: 'section',
        key: 'cars',
        weight: 4,
        updatedAt: T14,
      },
    });
    const results = await Promise.all([
      merge.mergeIfNeeded('u1', DEV_A, T14),
      merge.mergeIfNeeded('u1', DEV_A, T14),
    ]);
    expect(results.sort()).toEqual(['already', 'merged']);
    expect(await weights('USER', 'u1')).toEqual({ 'section=cars': 4 });
  });

  it('links without copying when the device has personalization off or already belongs to another account', async () => {
    await prisma.userInterest.createMany({
      data: [
        {
          subjectType: 'DEVICE',
          subjectId: DEV_A,
          dimension: 'section',
          key: 'cars',
          weight: 4,
          updatedAt: T14,
        },
        {
          subjectType: 'DEVICE',
          subjectId: DEV_B,
          dimension: 'section',
          key: 'buses',
          weight: 4,
          updatedAt: T14,
        },
      ],
    });
    await prisma.feedPersonalizationSetting.create({
      data: { subjectType: 'DEVICE', subjectId: DEV_A, enabled: false },
    });
    expect(await merge.mergeIfNeeded('u1', DEV_A, T14)).toBe('linked');
    expect(await merge.mergeIfNeeded('u1', DEV_B, T14)).toBe('merged');
    expect(await merge.mergeIfNeeded('u2', DEV_B, T14)).toBe('linked');
    expect(await weights('USER', 'u1')).toEqual({ 'section=buses': 4 });
    expect(await weights('USER', 'u2')).toEqual({});
  });

  it("is on by default, and turning it off deletes the account and its devices' interests and searches", async () => {
    expect(await personalization.get({ type: 'USER', id: 'u1' })).toEqual({
      enabled: true,
      updatedAt: null,
    });
    await prisma.userInterest.createMany({
      data: [
        {
          subjectType: 'DEVICE',
          subjectId: DEV_A,
          dimension: 'section',
          key: 'cars',
          weight: 4,
          updatedAt: T14,
        },
        {
          subjectType: 'USER',
          subjectId: 'u2',
          dimension: 'section',
          key: 'parts',
          weight: 4,
          updatedAt: T14,
        },
      ],
    });
    await merge.mergeIfNeeded('u1', DEV_A, T14);
    await prisma.userSearchEvent.create({
      data: { subjectType: 'USER', subjectId: 'u1', section: 'cars', query: 'x' },
    });

    const state = await personalization.set({ type: 'USER', id: 'u1' }, false);
    expect(state.enabled).toBe(false);
    expect(typeof state.updatedAt).toBe('string');
    expect(await prisma.userInterest.count({ where: { subjectId: { in: ['u1', DEV_A] } } })).toBe(
      0,
    );
    expect(await prisma.userSearchEvent.count({ where: { subjectId: 'u1' } })).toBe(0);
    expect(await weights('USER', 'u2')).toEqual({ 'section=parts': 4 });
    expect((await personalization.get({ type: 'USER', id: 'u1' })).enabled).toBe(false);

    expect((await personalization.set({ type: 'USER', id: 'u1' }, true)).enabled).toBe(true);
  });

  it('clears a guest device and keeps its switch as it is', async () => {
    await prisma.userInterest.create({
      data: {
        subjectType: 'DEVICE',
        subjectId: DEV_B,
        dimension: 'section',
        key: 'cars',
        weight: 4,
        updatedAt: T14,
      },
    });
    await prisma.userSearchEvent.create({
      data: { subjectType: 'DEVICE', subjectId: DEV_B, section: 'cars', query: 'x' },
    });
    await personalization.clear({ type: 'DEVICE', id: DEV_B });
    expect(await prisma.userInterest.count({ where: { subjectId: DEV_B } })).toBe(0);
    expect(await prisma.userSearchEvent.count({ where: { subjectId: DEV_B } })).toBe(0);
    expect(await personalization.get({ type: 'DEVICE', id: DEV_B })).toEqual({
      enabled: true,
      updatedAt: null,
    });
  });
});
