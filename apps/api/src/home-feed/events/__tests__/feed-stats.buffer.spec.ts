import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../redis/redis.service';
import { omanStatDay } from '../feed-stat-day';
import {
  FEED_STATS_BUFFER_KEY,
  FEED_STATS_FLUSHING_KEY,
  FeedStatsBuffer,
  FULL_UNITS,
  HALF_UNITS,
  parseStatField,
  splitBuffer,
  statField,
} from '../feed-stats.buffer';
import { fakeRedisService } from './fake-redis';

describe('omanStatDay', () => {
  it('uses Oman time (UTC+4) for the day', () => {
    expect(omanStatDay(new Date('2026-12-13T19:59:59.000Z'))).toBe('2026-12-13');
    expect(omanStatDay(new Date('2026-12-13T20:00:00.000Z'))).toBe('2026-12-14');
  });
});

describe('stat fields', () => {
  it('round-trips a field and rejects anything else', () => {
    const f = statField({
      entityType: 'LISTING',
      entityId: 'car-1',
      day: '2026-12-13',
      metric: 'impressions',
    });
    expect(parseStatField(f)).toEqual({
      entityType: 'LISTING',
      entityId: 'car-1',
      day: '2026-12-13',
      metric: 'impressions',
    });
    expect(parseStatField('JOB|x|2026-12-13|impressions')).toBeNull();
    expect(parseStatField('LISTING|x|13-12-2026|impressions')).toBeNull();
    expect(parseStatField('LISTING|x|2026-12-13|views')).toBeNull();
    expect(parseStatField('LISTING|x')).toBeNull();
  });

  it('turns half units into whole counts and keeps an odd half', () => {
    const day = '2026-12-13';
    const { rows, leftovers } = splitBuffer({
      [statField({ entityType: 'LISTING', entityId: 'a', day, metric: 'impressions' })]: '6',
      [statField({ entityType: 'LISTING', entityId: 'a', day, metric: 'favorites' })]: '3',
      [statField({ entityType: 'LISTING', entityId: 'b', day, metric: 'chats' })]: '1',
      'junk|field': '9',
      [statField({ entityType: 'CAR_SERVICE', entityId: 'c', day, metric: 'detailOpens' })]: '0',
    });
    expect(rows).toEqual([
      {
        entityType: 'LISTING',
        entityId: 'a',
        day,
        impressions: 3,
        detailOpens: 0,
        favorites: 1,
        chats: 0,
      },
    ]);
    expect(leftovers).toEqual([
      {
        field: statField({ entityType: 'LISTING', entityId: 'a', day, metric: 'favorites' }),
        units: 1,
      },
      {
        field: statField({ entityType: 'LISTING', entityId: 'b', day, metric: 'chats' }),
        units: 1,
      },
    ]);
  });
});

describe('FeedStatsBuffer', () => {
  function setup(opts: { failWrite?: boolean } = {}) {
    const redis = fakeRedisService();
    const executeRaw = jest.fn(async () => {
      if (opts.failWrite) throw new Error('db down');
      return 1;
    });
    const prisma = { $executeRaw: executeRaw } as unknown as PrismaService;
    const buffer = new FeedStatsBuffer(prisma, redis as unknown as RedisService);
    return { redis, buffer, executeRaw };
  }
  const day = '2026-12-13';

  it('adds increments and writes whole counts once a minute, keeping halves for later', async () => {
    const { redis, buffer, executeRaw } = setup();
    await buffer.add([
      { entityType: 'LISTING', entityId: 'a', day, metric: 'impressions', units: FULL_UNITS },
      { entityType: 'LISTING', entityId: 'a', day, metric: 'impressions', units: FULL_UNITS },
      { entityType: 'LISTING', entityId: 'a', day, metric: 'favorites', units: HALF_UNITS },
    ]);

    await expect(buffer.flush()).resolves.toEqual({ rows: 1 });
    expect(executeRaw).toHaveBeenCalledTimes(1);
    // The odd half favourite waits in the live buffer; the batch key is gone.
    expect(redis.client.hgetall(FEED_STATS_BUFFER_KEY)).toEqual({
      [statField({ entityType: 'LISTING', entityId: 'a', day, metric: 'favorites' })]: '1',
    });
    expect(redis.client.exists(FEED_STATS_FLUSHING_KEY)).toBe(0);

    // Another half makes one whole favourite on the next flush.
    await buffer.add([
      { entityType: 'LISTING', entityId: 'a', day, metric: 'favorites', units: HALF_UNITS },
    ]);
    await expect(buffer.flush()).resolves.toEqual({ rows: 1 });
    expect(redis.client.exists(FEED_STATS_BUFFER_KEY)).toBe(0);
  });

  it('puts every unit back when the database write fails', async () => {
    const { redis, buffer } = setup({ failWrite: true });
    await buffer.add([
      { entityType: 'LISTING', entityId: 'a', day, metric: 'impressions', units: 4 },
    ]);
    await expect(buffer.flush()).resolves.toEqual({ rows: 0, failed: true });
    expect(redis.client.hgetall(FEED_STATS_BUFFER_KEY)).toEqual({
      [statField({ entityType: 'LISTING', entityId: 'a', day, metric: 'impressions' })]: '4',
    });
    expect(redis.client.exists(FEED_STATS_FLUSHING_KEY)).toBe(0);
  });

  it('writes a batch left behind by a crash before taking the live buffer', async () => {
    const { redis, buffer, executeRaw } = setup();
    redis.client.hincrby(
      FEED_STATS_FLUSHING_KEY,
      statField({ entityType: 'LISTING', entityId: 'old', day, metric: 'chats' }),
      2,
    );
    redis.client.hincrby(
      FEED_STATS_BUFFER_KEY,
      statField({ entityType: 'LISTING', entityId: 'new', day, metric: 'chats' }),
      2,
    );
    await buffer.flush();
    expect(executeRaw).toHaveBeenCalledTimes(1);
    expect(redis.client.exists(FEED_STATS_BUFFER_KEY)).toBe(1);
    await buffer.flush();
    expect(executeRaw).toHaveBeenCalledTimes(2);
    expect(redis.client.exists(FEED_STATS_BUFFER_KEY)).toBe(0);
  });

  it('skips when another replica holds the lock, and does nothing on an empty buffer', async () => {
    const { redis, buffer, executeRaw } = setup();
    await expect(buffer.flush()).resolves.toEqual({ rows: 0 });
    redis.client.set('lock:home-feed-stats-flush', 'x', 'EX', 50, 'NX');
    await buffer.add([
      { entityType: 'LISTING', entityId: 'a', day, metric: 'impressions', units: 2 },
    ]);
    await expect(buffer.flush()).resolves.toEqual({ rows: 0, skippedDueToLock: true });
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it('never throws from add when Redis is down', async () => {
    const prisma = { $executeRaw: jest.fn() } as unknown as PrismaService;
    const buffer = new FeedStatsBuffer(
      prisma,
      fakeRedisService(undefined, false) as unknown as RedisService,
    );
    await expect(
      buffer.add([{ entityType: 'LISTING', entityId: 'a', day, metric: 'impressions', units: 2 }]),
    ).resolves.toBe(false);
    await expect(buffer.flush()).resolves.toEqual({ rows: 0 });
  });
});
