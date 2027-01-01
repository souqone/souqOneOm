import { FeedScoreService, FEED_SCORE_LOCK_KEY } from './feed-score.service';
import { FeedSellerStatsService, FEED_SELLER_STATS_LOCK_KEY } from './feed-seller-stats.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

function redisMock(ready = true, gotLock = true) {
  return {
    isReady: jest.fn().mockReturnValue(ready),
    setNX: jest.fn().mockResolvedValue(gotLock),
    del: jest.fn().mockResolvedValue(undefined),
  };
}

describe('FeedScoreService job wrapper', () => {
  afterEach(() => {
    delete process.env.HOME_FEED_PROJECTION_DISABLED;
  });

  it('runs under the Redis lock and frees it afterwards', async () => {
    const redis = redisMock();
    const service = new FeedScoreService({} as PrismaService, redis as unknown as RedisService);
    jest.spyOn(service, 'scoreAll').mockResolvedValue({ scored: 3, duplicates: 1 });
    await expect(service.runScheduled()).resolves.toEqual({ scored: 3, duplicates: 1 });
    expect(redis.setNX).toHaveBeenCalledWith(FEED_SCORE_LOCK_KEY, 'locked', 840);
    expect(redis.del).toHaveBeenCalledWith(FEED_SCORE_LOCK_KEY);
  });

  it('skips when another server holds the lock', async () => {
    const redis = redisMock(true, false);
    const service = new FeedScoreService({} as PrismaService, redis as unknown as RedisService);
    const scoreAll = jest.spyOn(service, 'scoreAll');
    await expect(service.runScheduled()).resolves.toMatchObject({ skippedDueToLock: true });
    expect(scoreAll).not.toHaveBeenCalled();
    expect(redis.del).not.toHaveBeenCalled();
  });

  it('does nothing when the home feed switch is off', async () => {
    process.env.HOME_FEED_PROJECTION_DISABLED = 'true';
    const redis = redisMock();
    const service = new FeedScoreService({} as PrismaService, redis as unknown as RedisService);
    await expect(service.runScheduled()).resolves.toMatchObject({ disabled: true });
    expect(redis.setNX).not.toHaveBeenCalled();
  });

  it('frees the lock and returns undefined when the run fails', async () => {
    const redis = redisMock();
    const service = new FeedScoreService({} as PrismaService, redis as unknown as RedisService);
    jest.spyOn(service, 'scoreAll').mockRejectedValue(new Error('db down'));
    await expect(service.runScheduled()).resolves.toBeUndefined();
    expect(redis.del).toHaveBeenCalledWith(FEED_SCORE_LOCK_KEY);
  });
});

describe('FeedScoreService.scoreAll batching', () => {
  it('walks visible rows by id in batches of 500 and stops on a short page', async () => {
    const page = (n: number, offset: number) =>
      Array.from({ length: n }, (_, i) => ({ id: `id${String(offset + i).padStart(4, '0')}` }));
    const findMany = jest
      .fn()
      .mockResolvedValueOnce(page(500, 0))
      .mockResolvedValueOnce(page(20, 500));
    const prisma = {
      feedItem: { findMany },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(0),
    };
    const service = new FeedScoreService(
      prisma as unknown as PrismaService,
      redisMock() as unknown as RedisService,
    );
    const scoreBatch = jest
      .spyOn(service, 'scoreBatch')
      .mockImplementation(async (rows) => rows.length);

    await expect(service.scoreAll()).resolves.toEqual({ scored: 520, duplicates: 0 });
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(findMany.mock.calls[0][0].where).toEqual({ isVisible: true });
    expect(findMany.mock.calls[1][0].where).toEqual({ isVisible: true, id: { gt: 'id0499' } });
    expect(scoreBatch).toHaveBeenCalledTimes(2);
  });
});

describe('FeedSellerStatsService job wrapper', () => {
  afterEach(() => {
    delete process.env.HOME_FEED_PROJECTION_DISABLED;
  });

  it('runs under its own lock', async () => {
    const redis = redisMock();
    const service = new FeedSellerStatsService(
      {} as PrismaService,
      redis as unknown as RedisService,
    );
    jest.spyOn(service, 'recompute').mockResolvedValue({ sellers: 4, removed: 1 });
    await expect(service.runNightly()).resolves.toEqual({ sellers: 4, removed: 1 });
    expect(redis.setNX).toHaveBeenCalledWith(FEED_SELLER_STATS_LOCK_KEY, 'locked', 3600);
    expect(redis.del).toHaveBeenCalledWith(FEED_SELLER_STATS_LOCK_KEY);
  });

  it('skips when locked elsewhere or switched off', async () => {
    const locked = new FeedSellerStatsService(
      {} as PrismaService,
      redisMock(true, false) as unknown as RedisService,
    );
    await expect(locked.runNightly()).resolves.toMatchObject({ skippedDueToLock: true });

    process.env.HOME_FEED_PROJECTION_DISABLED = 'true';
    const off = new FeedSellerStatsService(
      {} as PrismaService,
      redisMock() as unknown as RedisService,
    );
    await expect(off.runNightly()).resolves.toMatchObject({ disabled: true });
  });
});
