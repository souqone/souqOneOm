import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { FeedNewCountService, NEW_COUNT_CACHE_TTL_SECONDS, NEW_COUNT_WINDOW } from './feed-new-count.service';

const NOW = new Date('2026-12-13T12:00:00Z');
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

function setup(rows: Array<{ publishedAt: Date; sellerId: string }>) {
  const cache = new Map<string, unknown>();
  const findMany = jest.fn(async (args: { take: number }) => rows.slice(0, args.take));
  const prisma = { feedItem: { findMany } };
  const redis = {
    get: jest.fn(async (k: string) => (cache.has(k) ? JSON.parse(JSON.stringify(cache.get(k))) : null)),
    set: jest.fn(async (k: string, v: unknown) => {
      cache.set(k, v);
    }),
  };
  const service = new FeedNewCountService(prisma as unknown as PrismaService, redis as unknown as RedisService);
  return { service, findMany, redis };
}

describe('FeedNewCountService (contract section 6, G22)', () => {
  it('counts rows newer than since and leaves out the viewer’s own listings', async () => {
    const { service } = setup([
      { publishedAt: minutesAgo(1), sellerId: 'me' },
      { publishedAt: minutesAgo(2), sellerId: 'a' },
      { publishedAt: minutesAgo(3), sellerId: 'b' },
      { publishedAt: minutesAgo(30), sellerId: 'c' },
    ]);
    const res = await service.count({ section: 'cars', since: minutesAgo(10).toISOString(), userId: 'me', now: NOW });
    expect(res).toEqual({ count: 2, capped: false, checkedAt: NOW.toISOString() });
  });

  it('stops at 99 and says capped', async () => {
    const rows = Array.from({ length: 150 }, (_, i) => ({ publishedAt: minutesAgo(1 + i / 100), sellerId: `s${i}` }));
    const { service } = setup(rows);
    const res = await service.count({ section: 'all', since: minutesAgo(60).toISOString(), userId: null, now: NOW });
    expect(res.count).toBe(99);
    expect(res.capped).toBe(true);
  });

  it('shares one list per section for 30 seconds', async () => {
    const { service, findMany, redis } = setup([{ publishedAt: minutesAgo(1), sellerId: 'a' }]);
    await service.count({ section: 'parts', since: minutesAgo(5).toISOString(), userId: 'x', now: NOW });
    await service.count({ section: 'parts', since: minutesAgo(9).toISOString(), userId: 'y', now: NOW });
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0]).toMatchObject({ take: NEW_COUNT_WINDOW, where: { isVisible: true, section: 'parts' } });
    expect(redis.set).toHaveBeenCalledWith('home:feed:new:parts', expect.anything(), NEW_COUNT_CACHE_TTL_SECONDS);
  });

  it('answers 400 when since is older than 24 hours', async () => {
    const { service } = setup([]);
    await expect(
      service.count({ section: 'all', since: minutesAgo(24 * 60 + 1).toISOString(), userId: null, now: NOW }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('still answers from the database when the cache fails', async () => {
    const { service, redis } = setup([{ publishedAt: minutesAgo(1), sellerId: 'a' }]);
    redis.get.mockRejectedValueOnce(new Error('down'));
    redis.set.mockRejectedValueOnce(new Error('down'));
    const res = await service.count({ section: 'all', since: minutesAgo(5).toISOString(), userId: null, now: NOW });
    expect(res.count).toBe(1);
  });
});
