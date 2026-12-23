import { homeAds, homeWorld, IN_MUSCAT } from '../../../test/helpers/home-feed-world';
import { ResolvedLocation } from './feed-location.service';
import { indexAfterRows, isLegacyHomeClient, LegacyHomeFeedResponse, LegacyStripItem } from './legacy-home-feed';

const stripsOf = (page: LegacyHomeFeedResponse) => page.items.filter((item): item is LegacyStripItem => item.kind === 'strip');

describe('home for apps before contract 4', () => {
  const env = process.env;
  beforeEach(() => {
    process.env = { ...env, HOME_FEED_V2_ENABLED: 'true' };
  });
  afterAll(() => {
    process.env = env;
  });

  it.each([
    [undefined, true],
    ['', true],
    ['abc', true],
    ['3', true],
    ['4', false],
    ['12', false],
  ])('contract header %p: old response %p', (header, legacy) => {
    expect(isLegacyHomeClient(header)).toBe(legacy);
  });

  it.each<[string, Partial<ResolvedLocation>, string, Record<string, unknown>]>([
    ['a wilaya', { wilayaId: 11, wilayaName: 'بوشر' }, 'خدمات بالقرب منك في بوشر', { wilayaId: 11 }],
    ['a governorate', {}, 'خدمات بالقرب منك في مسقط', { governorateId: 1 }],
  ])('names %s in the services strip and links to it', async (_place, over, title, filter) => {
    const page = await homeWorld(homeAds(), { location: { ...IN_MUSCAT, ...over } }).legacyHome();
    expect(stripsOf(page)[0].strip).toMatchObject({
      type: 'nearby_services',
      title,
      seeAll: { section: 'services', ...filter },
    });
  });

  it('never gets the word that the phone is outside the service area', async () => {
    const outside: ResolvedLocation = { ...IN_MUSCAT, outsideServiceArea: true };
    const page = await homeWorld(homeAds(), { location: outside }).legacyHome();
    expect(Object.keys(page.location)).toEqual(['source', 'governorateId', 'governorateName', 'wilayaId', 'wilayaName']);
  });

  it('sizes a photo by its card: 800 on a large one, 400 on a small one and in a strip', async () => {
    const page = await homeWorld(homeAds(), { engaged: ['cars-3'] }).legacyHome();
    const widths = (card: Record<string, unknown>) => JSON.stringify(card.images ?? card.profileImageUrl).match(/w_\d+/g);
    for (const item of page.items) {
      if (item.kind === 'card') expect(widths(item.card)).toEqual([item.layout === 'large' ? 'w_800' : 'w_400']);
    }
    const inStrips = stripsOf(page).flatMap((item) => item.strip.items);
    expect(inStrips).toHaveLength(6);
    for (const { card } of inStrips) expect(widths(card)).toEqual(['w_400']);
  });

  it('fills quick picks from engagement only, and has no strips when Redis is down', async () => {
    const { legacyHome, store } = homeWorld(homeAds());
    expect(stripsOf(await legacyHome()).map((item) => item.strip.type)).toEqual(['nearby_services']);
    store.available = false;
    expect(stripsOf(await legacyHome())).toEqual([]);
  });
});

describe('indexAfterRows', () => {
  it('counts a large card as one row and two small cards as one row', () => {
    expect(indexAfterRows(['large', 'small', 'small', 'small', 'small'], 2)).toBe(3);
    expect(indexAfterRows(['small', 'small', 'small', 'small', 'large'], 2)).toBe(4);
    expect(indexAfterRows(['small', 'small'], 5)).toBe(2);
  });
});
