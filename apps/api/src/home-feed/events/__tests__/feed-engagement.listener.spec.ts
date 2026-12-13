import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../redis/redis.service';
import { FeedEngagementListener } from '../feed-engagement.listener';
import { FeedInterestsWriter } from '../feed-interests.writer';
import { FEED_STATS_BUFFER_KEY, FeedStatsBuffer, statField } from '../feed-stats.buffer';
import { FakeRedisClient, fakeRedisService } from './fake-redis';

const AT = new Date('2026-12-13T08:00:00.000Z');

function setup(
  user: { createdAt: Date; phoneVerifiedAt: Date | null } = {
    createdAt: new Date('2025-01-01'),
    phoneVerifiedAt: new Date('2025-01-02'),
  },
  ready = true,
) {
  const prisma = {
    feedItem: {
      findUnique: jest.fn(async (args: { where: { entityType_entityId: { entityId: string } } }) =>
        args.where.entityType_entityId.entityId === 'car-1' ? { sellerId: 'seller-1' } : null,
      ),
    },
    user: { findUnique: jest.fn(async () => user) },
  } as unknown as PrismaService;
  const client = new FakeRedisClient();
  const redis = fakeRedisService(client, ready) as unknown as RedisService;
  const writer = new FeedInterestsWriter(prisma, redis);
  const listener = new FeedEngagementListener(
    prisma,
    redis,
    new FeedStatsBuffer(prisma, redis),
    writer,
  );
  const counts = () => client.hgetall(FEED_STATS_BUFFER_KEY);
  return { listener, counts };
}

const fav = (actorUserId: string, entityId = 'car-1') =>
  ({ kind: 'favorite', entityType: 'LISTING', entityId, actorUserId, at: AT }) as const;
const field = (metric: 'favorites' | 'chats') =>
  statField({ entityType: 'LISTING', entityId: 'car-1', day: '2026-12-13', metric });

describe('FeedEngagementListener', () => {
  it('counts a favourite and a chat once per account and listing', async () => {
    const { listener, counts } = setup();
    expect(await listener.handle(fav('buyer-1'))).toBe(true);
    expect(await listener.handle(fav('buyer-1'))).toBe(false);
    expect(await listener.handle({ ...fav('buyer-1'), kind: 'chat' })).toBe(true);
    expect(counts()).toEqual({ [field('favorites')]: '2', [field('chats')]: '2' });
  });

  it("skips the seller's own listing and listings the home doesn't have", async () => {
    const { listener, counts } = setup();
    expect(await listener.handle(fav('seller-1'))).toBe(false);
    expect(await listener.handle(fav('buyer-1', 'car-404'))).toBe(false);
    expect(
      await listener.handle({ ...fav('buyer-1'), entityType: 'NOT_A_TYPE' as 'LISTING' }),
    ).toBe(false);
    expect(counts()).toEqual({});
  });

  it('counts an unconfirmed account half', async () => {
    const { listener, counts } = setup({
      createdAt: new Date('2025-01-01'),
      phoneVerifiedAt: null,
    });
    await listener.handle(fav('buyer-1'));
    expect(counts()).toEqual({ [field('favorites')]: '1' });
  });

  it('does nothing and never throws when Redis is down or the switch is off', async () => {
    expect(await setup(undefined, false).listener.handle(fav('buyer-1'))).toBe(false);
    const { listener, counts } = setup();
    process.env.HOME_FEED_EVENTS_DISABLED = 'true';
    try {
      expect(await listener.handle(fav('buyer-1'))).toBe(false);
    } finally {
      delete process.env.HOME_FEED_EVENTS_DISABLED;
    }
    expect(counts()).toEqual({});
  });
});
