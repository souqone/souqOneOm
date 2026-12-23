import { Logger } from '@nestjs/common';
import { feedAd, HOME_NOW } from '../../../test/helpers/home-feed-ads';
import { homeAds, homeWorld, IN_MUSCAT, moduleIds, several } from '../../../test/helpers/home-feed-world';
import { ENTITY_TYPES } from '../../common/constants/entity-types.constants';

const DAY_MS = 86_400_000;
const daysAgo = (days: number) => new Date(HOME_NOW.getTime() - days * DAY_MS);
const NOWHERE = { ...IN_MUSCAT, source: 'none' as const, governorateId: null, governorateName: null };

describe('home modules', () => {
  const env = process.env;
  beforeEach(() => {
    process.env = { ...env, HOME_FEED_V2_ENABLED: 'true' };
  });
  afterEach(() => {
    process.env = env;
    jest.restoreAllMocks();
  });

  describe('quick picks', () => {
    it('puts the ads people interact with first, then the best recent ones with a photo', async () => {
      const { home } = homeWorld(
        [
          feedAd(ENTITY_TYPES.LISTING, 1, { baseScore: 0.99, publishedAt: daysAgo(15) }),
          feedAd(ENTITY_TYPES.LISTING, 2, { baseScore: 0.98, imageCount: 0 }),
          ...several(35, (n) => feedAd(ENTITY_TYPES.BUS_LISTING, n)),
          feedAd(ENTITY_TYPES.SPARE_PART, 1, { baseScore: 0.01 }),
        ],
        { engaged: ['parts-1'] },
      );
      const { quickPicks } = moduleIds((await home()).modules);
      expect(quickPicks).toEqual(['parts-1', ...several(9, (n) => `buses-${n}`)]);
    });

    it.each([
      [15, 0],
      [20, 0],
      [24, 4],
      [40, 10],
    ])('with %i ads takes %i, so the list keeps a full page', async (ads, taken) => {
      const { home } = homeWorld(several(ads, (n) => feedAd(ENTITY_TYPES.LISTING, n)));
      const page = await home();
      expect(moduleIds(page.modules).quickPicks).toHaveLength(taken);
      expect(page.items.length).toBeGreaterThanOrEqual(Math.min(ads, 19));
    });

    it('takes at most two ads of one seller, engaged and filled together', async () => {
      const { home } = homeWorld(
        [
          ...several(5, (n) => feedAd(ENTITY_TYPES.LISTING, n, { sellerId: 'busy' })),
          ...several(30, (n) => feedAd(ENTITY_TYPES.BUS_LISTING, n, { baseScore: 0.5 - n / 1000 })),
        ],
        { engaged: ['cars-5'] },
      );
      const { quickPicks } = moduleIds((await home()).modules);
      expect(quickPicks).toHaveLength(10);
      expect(quickPicks.filter((id) => id.startsWith('cars-'))).toEqual(['cars-5', 'cars-1']);
    });
  });

  describe('services near the viewer', () => {
    const at = (n: number, latitude: number, over = {}) => feedAd(ENTITY_TYPES.CAR_SERVICE, n, { latitude, longitude: 58.4, ...over });
    const point = { latitude: 23.55, longitude: 58.4 };

    it('are the nearest ones first when there is a point, and none further than 25 km', async () => {
      const { home } = homeWorld([at(1, 23.6), at(2, 23.56), at(3, 23.8)], { location: { ...IN_MUSCAT, source: 'gps', point } });
      expect(moduleIds((await home()).modules).nearbyServices).toEqual(['services-2', 'services-1']);
    });

    it('are the ones of the governorate when nothing is in reach of the point', async () => {
      const { home } = homeWorld([at(1, 24.5)], { location: { ...IN_MUSCAT, source: 'gps', point } });
      expect(moduleIds((await home()).modules).nearbyServices).toEqual(['services-1']);
    });

    it('start with the viewer’s wilaya, whatever the score', async () => {
      const { home } = homeWorld(
        [at(1, 23.6, { wilayaId: 12 }), at(2, 23.6, { wilayaId: 11, baseScore: 0.01 }), at(3, 23.6, { governorateId: 2 })],
        { location: { ...IN_MUSCAT, source: 'manual', wilayaId: 11, wilayaName: 'بوشر' } },
      );
      expect(moduleIds((await home()).modules).nearbyServices).toEqual(['services-2', 'services-1']);
    });

    it('are left out when nobody knows where the viewer is', async () => {
      const { home } = homeWorld([at(1, 23.6)], { location: NOWHERE });
      expect(moduleIds((await home()).modules).nearbyServices).toEqual([]);
    });
  });

  describe('operators', () => {
    const operators = (count: number, over = {}) => several(count, (n) => feedAd(ENTITY_TYPES.OPERATOR_LISTING, n, over));

    it('shows ten, and counts everyone connected among the best hundred', async () => {
      const online = { isOnline: true, averageRating: 4.5, reviewCount: 3 };
      const live = { 'seller-of-operators-1': online, 'seller-of-operators-50': online, 'seller-of-operators-101': online };
      const { home } = homeWorld(operators(101), { live });
      const { modules } = await home();
      expect(moduleIds(modules).operators).toEqual(several(10, (n) => `operators-${n}`));
      expect(modules?.operatorsOnline).toBe(2);
      expect(modules?.operators[0].card).toMatchObject(online);
      expect(modules?.operators[1].card).toMatchObject({ isOnline: false, averageRating: null, reviewCount: 0 });
    });

    it('puts the ones near the viewer before slightly better ones far away', async () => {
      const far = feedAd(ENTITY_TYPES.OPERATOR_LISTING, 1, { governorateId: 2, wilayaId: 21, baseScore: 0.8 });
      const near = feedAd(ENTITY_TYPES.OPERATOR_LISTING, 2, { baseScore: 0.78 });
      const { home } = homeWorld([far, near]);
      expect(moduleIds((await home()).modules).operators).toEqual(['operators-2', 'operators-1']);
    });
  });

  it('leaves blocked sellers out of all three, and out of the online count', async () => {
    const online = { isOnline: true, averageRating: null, reviewCount: 0 };
    const { home } = homeWorld(homeAds(), {
      blocked: ['seller-of-services-1', 'seller-of-cars-1', 'seller-of-operators-1'],
      live: { 'seller-of-operators-1': online },
    });
    const { modules } = await home();
    const ids = Object.values(moduleIds(modules)).flat();
    expect(ids).toEqual(expect.arrayContaining(['services-2', 'cars-2', 'operators-2']));
    expect(ids.filter((id) => ['services-1', 'cars-1', 'operators-1'].includes(id))).toEqual([]);
    expect(modules?.operatorsOnline).toBe(0);
  });

  it('drops an ad hidden since the pools were read', async () => {
    const { home, table } = homeWorld(homeAds());
    table.hidden.add(`${ENTITY_TYPES.OPERATOR_LISTING}:operators-1`);
    expect(moduleIds((await home()).modules).operators).toEqual(['operators-2', 'operators-3']);
  });

  it('are not read for one section', async () => {
    const { home, table } = homeWorld(homeAds());
    expect((await home({ query: { section: 'services' } })).modules).toBeNull();
    expect(table.topByScore.mock.calls.every(([scope]) => scope === 'services')).toBe(true);
  });

  it('a failure sends the list without them, and is logged', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { home, table } = homeWorld(homeAds());
    const read = table.topByScore.getMockImplementation();
    table.topByScore.mockImplementation(async (scope, governorateId, take) => {
      if (scope === 'operators') throw new Error('database down');
      return read ? read(scope, governorateId, take) : [];
    });
    const page = await home();
    expect(page.modules).toBeNull();
    expect(page.items).toHaveLength(20);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('database down'));
  });
});
