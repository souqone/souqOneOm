import { homeAds, homeWorld } from '../../../test/helpers/home-feed-world';
import { createMockPrisma, createTypedMock } from '../../../test/helpers/mock-factory';
import type { JwtPayload } from '../../auth/auth.types';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { FeedDeviceMergeService } from '../personalization/feed-device-merge.service';
import { FeedNewCountService } from './feed-new-count.service';
import { HomeFeedNewCountQueryDto } from './home-feed-new-count.dto';
import { HomeFeedController } from './home-feed.controller';

const DEVICE = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

const GUEST = undefined;
const as = (sub: string) => createTypedMock<JwtPayload>({ sub });

/** The real feed and new-count services; only the database and the cache are stand-ins. */
function homeController() {
  const findMany = jest.fn(async (_args: { where: Record<string, unknown> }) => [
    { publishedAt: new Date(), sellerId: 'someone-selling' },
  ]);
  const controller = new HomeFeedController(
    homeWorld(homeAds()).service,
    new FeedNewCountService(
      createMockPrisma<PrismaService>({ feedItem: { findMany } }),
      createTypedMock<RedisService>({ get: async () => null, set: async () => undefined }),
    ),
    createTypedMock<FeedDeviceMergeService>({ mergeIfNeeded: async () => 'skipped' }),
  );
  const since = new Date(Date.now() - 60_000).toISOString();
  return {
    findMany,
    feed: (viewer?: JwtPayload) => controller.getFeed({}, DEVICE, viewer),
    newCount: (query: Partial<HomeFeedNewCountQueryDto> = {}, viewer?: JwtPayload) =>
      controller.getNewCount({ since, ...query }, DEVICE, viewer),
  };
}

describe('HomeFeedController', () => {
  it.each([
    ['a guest', GUEST],
    ['a signed-in user', as('someone')],
  ])('serves the home and its new-listings count to %s', async (_who, viewer) => {
    const { feed, newCount } = homeController();
    const page = await feed(viewer);
    expect(page.contractVersion).toBe(2);
    expect(page.items.length).toBeGreaterThan(0);
    await expect(newCount({}, viewer)).resolves.toMatchObject({ count: 1, capped: false });
  });

  it.each([
    [undefined, { not: 'operators' }],
    ['all', { not: 'operators' }],
    ['cars', 'cars'],
    ['operators', 'operators'],
  ] as const)('counts the new listings of tab %s among its own rows', async (section, rows) => {
    const { newCount, findMany } = homeController();
    await newCount({ section });
    expect(findMany.mock.calls[0][0].where).toMatchObject({ section: rows });
  });
});
