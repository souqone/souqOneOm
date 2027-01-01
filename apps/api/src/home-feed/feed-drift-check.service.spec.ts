import {
  FeedDriftCheckService,
  FEED_DRIFT_ENQUEUE_CAP,
  FEED_DRIFT_LOCK_KEY,
} from './feed-drift-check.service';
import {
  FeedRetentionService,
  DAILY_STATS_RETENTION_DAYS,
  SEARCH_EVENTS_RETENTION_DAYS,
  INTERESTS_RETENTION_DAYS,
} from './feed-retention.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { Queue } from 'bull';

function redisMock(ready = true, gotLock = true) {
  return {
    isReady: jest.fn().mockReturnValue(ready),
    setNX: jest.fn().mockResolvedValue(gotLock),
    del: jest.fn().mockResolvedValue(undefined),
  };
}

const emptyDelegate = () => ({ findMany: jest.fn().mockResolvedValue([]) });

function prismaWith(source: string[], feed: string[]) {
  return {
    listing: { findMany: jest.fn().mockResolvedValue(source.map((id) => ({ id }))) },
    busListing: emptyDelegate(),
    equipmentListing: emptyDelegate(),
    sparePart: emptyDelegate(),
    carService: emptyDelegate(),
    operatorListing: emptyDelegate(),
    feedItem: {
      findMany: jest
        .fn()
        .mockImplementation(({ where }) =>
          Promise.resolve(
            where.entityType === 'LISTING' ? feed.map((entityId) => ({ entityId })) : [],
          ),
        ),
    },
  };
}

describe('FeedDriftCheckService', () => {
  afterEach(() => {
    delete process.env.HOME_FEED_PROJECTION_DISABLED;
  });

  it('queues a projection job for every missing and every stale row, and writes nothing itself', async () => {
    const prisma = prismaWith(['a', 'b', 'c'], ['b', 'c', 'z']);
    const queue = { addBulk: jest.fn().mockResolvedValue([]) };
    const service = new FeedDriftCheckService(
      prisma as unknown as PrismaService,
      redisMock() as unknown as RedisService,
      queue as unknown as Queue,
    );
    const result = await service.checkAndHeal();

    const cars = result.types.find((t) => t.entityType === 'LISTING')!;
    expect(cars).toMatchObject({
      sourceVisible: 3,
      feedVisible: 3,
      missing: 1,
      stale: 1,
      enqueued: 2,
    });
    expect(queue.addBulk).toHaveBeenCalledTimes(1);
    const jobs = queue.addBulk.mock.calls[0][0];
    expect(jobs.map((j: { data: { entityId: string } }) => j.data.entityId).sort()).toEqual([
      'a',
      'z',
    ]);
    expect(jobs[0]).toMatchObject({
      name: 'project-entity',
      data: { entityType: 'LISTING', action: 'DRIFT_CHECK' },
    });
    expect(result.enqueueCapHit).toBe(false);
  });

  it('uses the same visibility rule as search for the listing table', async () => {
    const prisma = prismaWith([], []);
    const service = new FeedDriftCheckService(
      prisma as unknown as PrismaService,
      redisMock() as unknown as RedisService,
      { addBulk: jest.fn() } as unknown as Queue,
    );
    await service.checkAndHeal();
    expect(prisma.listing.findMany.mock.calls[0][0].where).toEqual({
      status: 'ACTIVE',
      hiddenByOwnerStatus: false,
      hiddenByModeration: false,
      seller: { status: 'ACTIVE' },
    });
  });

  it('stops queueing at the per-run cap', async () => {
    const ids = Array.from({ length: FEED_DRIFT_ENQUEUE_CAP + 5 }, (_, i) => `id${i}`);
    const queue = { addBulk: jest.fn().mockResolvedValue([]) };
    const service = new FeedDriftCheckService(
      prismaWith(ids, []) as unknown as PrismaService,
      redisMock() as unknown as RedisService,
      queue as unknown as Queue,
    );
    const result = await service.checkAndHeal();
    expect(queue.addBulk.mock.calls[0][0]).toHaveLength(FEED_DRIFT_ENQUEUE_CAP);
    expect(result.enqueueCapHit).toBe(true);
  });

  it('runs under its lock and skips when switched off or locked elsewhere', async () => {
    const redis = redisMock();
    const service = new FeedDriftCheckService(
      {} as PrismaService,
      redis as unknown as RedisService,
      {} as Queue,
    );
    jest.spyOn(service, 'checkAndHeal').mockResolvedValue({ types: [], enqueueCapHit: false });
    await service.runNightly();
    expect(redis.setNX).toHaveBeenCalledWith(FEED_DRIFT_LOCK_KEY, 'locked', 1800);
    expect(redis.del).toHaveBeenCalledWith(FEED_DRIFT_LOCK_KEY);

    const locked = new FeedDriftCheckService(
      {} as PrismaService,
      redisMock(true, false) as unknown as RedisService,
      {} as Queue,
    );
    await expect(locked.runNightly()).resolves.toMatchObject({ skippedDueToLock: true });

    process.env.HOME_FEED_PROJECTION_DISABLED = 'true';
    await expect(service.runNightly()).resolves.toMatchObject({ disabled: true });
  });
});

describe('FeedRetentionService', () => {
  it('deletes stats older than 180 days and searches older than 90 days', async () => {
    const prisma = {
      listingDailyStat: { deleteMany: jest.fn().mockResolvedValue({ count: 7 }) },
      userSearchEvent: { deleteMany: jest.fn().mockResolvedValue({ count: 3 }) },
      userInterest: { deleteMany: jest.fn().mockResolvedValue({ count: 5 }) },
      feedPersonalizationSetting: { deleteMany: jest.fn().mockResolvedValue({ count: 2 }) },
      similarServing: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
      similarEvent: { deleteMany: jest.fn().mockResolvedValue({ count: 4 }) },
      listingViewLog: { deleteMany: jest.fn().mockResolvedValue({ count: 6 }) },
    };
    const service = new FeedRetentionService(
      prisma as unknown as PrismaService,
      redisMock() as unknown as RedisService,
    );
    const now = new Date('2026-12-12T01:00:00Z');
    await expect(service.purge(now)).resolves.toEqual({
      dailyStatsDeleted: 7,
      searchEventsDeleted: 3,
      interestsDeleted: 5,
      deviceSettingsDeleted: 2,
      similarLogDeleted: 11,
    });

    expect(DAILY_STATS_RETENTION_DAYS).toBe(180);
    expect(SEARCH_EVENTS_RETENTION_DAYS).toBe(90);
    expect(prisma.listingDailyStat.deleteMany).toHaveBeenCalledWith({
      where: { day: { lt: new Date('2026-06-15T00:00:00Z') } },
    });
    expect(prisma.userSearchEvent.deleteMany).toHaveBeenCalledWith({
      where: { createdAt: { lt: new Date('2026-09-13T01:00:00Z') } },
    });
    expect(INTERESTS_RETENTION_DAYS).toBe(180);
    expect(prisma.userInterest.deleteMany).toHaveBeenCalledWith({
      where: { updatedAt: { lt: new Date('2026-06-15T01:00:00Z') } },
    });
    expect(prisma.similarServing.deleteMany).toHaveBeenCalledWith({
      where: { createdAt: { lt: new Date('2026-06-15T01:00:00Z') } },
    });
    expect(prisma.similarEvent.deleteMany).toHaveBeenCalledWith({ where: { at: { lt: new Date('2026-06-15T01:00:00Z') } } });
    expect(prisma.listingViewLog.deleteMany).toHaveBeenCalledWith({ where: { day: { lt: new Date('2026-06-15T00:00:00Z') } } });
    // Only device rows that hold the default; an "off" choice is kept.
    expect(prisma.feedPersonalizationSetting.deleteMany).toHaveBeenCalledWith({
      where: {
        subjectType: 'DEVICE',
        enabled: true,
        updatedAt: { lt: new Date('2026-06-15T01:00:00Z') },
      },
    });
  });

  it('still runs when the feed switch is off', async () => {
    process.env.HOME_FEED_PROJECTION_DISABLED = 'true';
    const service = new FeedRetentionService(
      {} as PrismaService,
      redisMock() as unknown as RedisService,
    );
    const purge = jest.spyOn(service, 'purge').mockResolvedValue({
      dailyStatsDeleted: 0,
      searchEventsDeleted: 0,
      interestsDeleted: 0,
      deviceSettingsDeleted: 0,
      similarLogDeleted: 0,
    });
    await service.runNightly();
    expect(purge).toHaveBeenCalled();
    delete process.env.HOME_FEED_PROJECTION_DISABLED;
  });
});
