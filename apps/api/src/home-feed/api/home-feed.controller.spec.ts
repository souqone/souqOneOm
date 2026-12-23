import { HOME_NOW } from '../../../test/helpers/home-feed-ads';
import { homeAds, homeWorld } from '../../../test/helpers/home-feed-world';
import { createTypedMock } from '../../../test/helpers/mock-factory';
import type { JwtPayload } from '../../auth/auth.types';
import { FeedDeviceMergeService } from '../personalization/feed-device-merge.service';
import { FeedNewCountService, NewCountResponse } from './feed-new-count.service';
import { HomeFeedController } from './home-feed.controller';

const NEW_ADS: NewCountResponse = { count: 3, capped: false, checkedAt: HOME_NOW.toISOString() };
const SINCE = HOME_NOW.toISOString();
const DEVICE = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

const GUEST = undefined;
const as = (sub: string) => createTypedMock<JwtPayload>({ sub });

function homeController() {
  const count = jest.fn(async () => NEW_ADS);
  const controller = new HomeFeedController(
    homeWorld(homeAds()).service,
    createTypedMock<FeedNewCountService>({ count }),
    createTypedMock<FeedDeviceMergeService>({ mergeIfNeeded: async () => 'skipped' }),
  );
  return {
    controller,
    count,
    feed: async (contract: string | undefined, viewer?: JwtPayload) => controller.getFeed({}, DEVICE, contract, viewer),
    newCount: async (contract: string | undefined, viewer?: JwtPayload) =>
      controller.getNewCount({ since: SINCE }, DEVICE, contract, viewer),
  };
}

describe('who the home is open for', () => {
  const env = process.env;
  beforeEach(() => {
    process.env = { ...env, HOME_FEED_V2_ALLOWLIST: 'owner-1, owner-2' };
    delete process.env.HOME_FEED_V2_ENABLED;
  });
  afterAll(() => {
    process.env = env;
  });

  it.each([
    ['a guest', GUEST],
    ['an account off the allowlist', as('someone')],
  ])('contract 4 gets the home and its new-listings count, flag or no flag: %s', async (_who, viewer) => {
    const { feed, newCount } = homeController();
    const page = await feed('4', viewer);
    expect(page.contractVersion).toBe(2);
    expect(page.items.length).toBeGreaterThan(0);
    await expect(newCount('4', viewer)).resolves.toBe(NEW_ADS);
  });

  it.each([
    ['contract 3, a guest', '3', GUEST],
    ['contract 3, an account off the allowlist', '3', as('someone')],
    ['no contract header', undefined, GUEST],
  ])('an older app off the allowlist keeps its 404: %s', async (_who, contract, viewer) => {
    const { feed, newCount, count } = homeController();
    const closed = { status: 404, response: { statusCode: 404, code: 'HOME_FEED_DISABLED', message: 'الصفحة غير متاحة' } };
    await expect(feed(contract, viewer)).rejects.toMatchObject(closed);
    await expect(newCount(contract, viewer)).rejects.toMatchObject(closed);
    expect(count).not.toHaveBeenCalled();
  });

  it('an older app on the allowlist still gets the old answer', async () => {
    const { feed, newCount } = homeController();
    const page = await feed('3', as('owner-2'));
    expect(page.contractVersion).toBe(1);
    await expect(newCount('3', as('owner-2'))).resolves.toBe(NEW_ADS);
  });

  it('config answers by the flag alone, so an older app picks its home as before', () => {
    const { controller } = homeController();
    expect([GUEST, as('someone'), as('owner-2')].map((viewer) => controller.config(viewer).enabled)).toEqual([false, false, true]);
    process.env.HOME_FEED_V2_ENABLED = 'true';
    expect(controller.config(GUEST)).toEqual({ enabled: true });
  });
});
