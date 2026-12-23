import { feedAd, HOME_NOW } from '../../../test/helpers/home-feed-ads';
import { homeAds, homeWorld, IN_MUSCAT, idsOf, moduleIds, several } from '../../../test/helpers/home-feed-world';
import { ENTITY_TYPES } from '../../common/constants/entity-types.constants';
import { CANDIDATE_POOLS } from '../ranking/feed-ranking.config';
import { decodeFeedCursor, encodeFeedCursor } from '../session/feed-cursor';
import { FEED_SESSION_BATCH_SIZE } from '../session/feed-session.constants';
import { FeedSessionExpiredException, InvalidFeedCursorException } from '../session/feed-session.errors';
import { HomeFeedResponse } from './home-feed.contract';
import { HomeFeedRequest } from './home-feed.service';

const cars = (count: number, sellers = count) =>
  several(count, (n) => feedAd(ENTITY_TYPES.LISTING, n, { sellerId: `s${n % sellers}` }));

type ReadPage = (over?: Partial<HomeFeedRequest>) => Promise<HomeFeedResponse>;

/** Every page from the first to the last, for the same viewer. */
async function allPages(home: ReadPage, over: Partial<HomeFeedRequest>): Promise<HomeFeedResponse[]> {
  const pages = [await home(over)];
  while (pages[pages.length - 1].hasMore) {
    if (pages.length > 30) throw new Error('the feed never ends');
    const cursor = pages[pages.length - 1].nextCursor ?? undefined;
    pages.push(await home({ ...over, query: { cursor, limit: over.query?.limit } }));
  }
  return pages;
}

const listIds = (pages: readonly HomeFeedResponse[]) => pages.flatMap((page) => idsOf(page.items));

describe('HomeFeedService', () => {
  const env = process.env;
  beforeEach(() => {
    process.env = { ...env, HOME_FEED_V2_ENABLED: 'true' };
  });
  afterAll(() => {
    process.env = env;
  });

  it('serves the first page from a new session with contract keys and a session cursor', async () => {
    const { home, store } = homeWorld(cars(40));
    const page = await home({ query: { section: 'cars', limit: 10 } });
    expect(page.sessionId).toMatch(/^session_/);
    expect(page.section).toBe('cars');
    expect(page.items).toHaveLength(10);
    for (const { key } of page.items) expect(key).toMatch(/^CAR:cars-\d+$/);
    expect(page.hasMore).toBe(true);
    expect(decodeFeedCursor(page.nextCursor ?? '')).toMatchObject({ kind: 's', sessionId: page.sessionId, section: 'cars' });
    expect(store.sessions.size).toBe(1);
  });

  it('never repeats a card across pages, and walks the whole session to the end', async () => {
    const { home } = homeWorld(cars(45, 9));
    const pages = await allPages(home, { query: { section: 'cars', limit: 10 } });
    const seen = listIds(pages);
    expect(pages[pages.length - 1].nextCursor).toBeNull();
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toHaveLength(45);
  });

  it('keeps small cards in pairs on every page but the last', async () => {
    const { home } = homeWorld(cars(31, 7));
    const pages = await allPages(home, { userId: null, query: { section: 'cars', limit: 11 } });
    expect(pages.length).toBeGreaterThan(2);
    for (const page of pages.slice(0, -1)) {
      const layouts = page.items.map((item) => item.layout);
      const smallsAtTheEnd = layouts.length - 1 - layouts.lastIndexOf('large');
      expect(smallsAtTheEnd % 2).toBe(0);
    }
  });

  it('drops blocked sellers (G11) and listings hidden since the session was made (G12)', async () => {
    const { home, table } = homeWorld(cars(30), { blocked: ['s2'] });
    const first = await home({ query: { section: 'cars', limit: 10 } });
    table.hidden.add(`${ENTITY_TYPES.LISTING}:cars-25`);
    const rest = await allPages(home, { query: { cursor: first.nextCursor ?? undefined, limit: 10 } });
    const seen = listIds([first, ...rest]);
    expect(seen).toHaveLength(28);
    expect(seen).not.toContain('cars-2');
    expect(seen).not.toContain('cars-25');
  });

  it('adds the next batch without anything already shown when the session runs out (G20)', async () => {
    const { home, store } = homeWorld(cars(650, 50));
    const first = await home({ query: { section: 'cars', limit: 30 } });
    const sessionId = first.sessionId ?? '';
    expect(store.sessions.get(sessionId)?.entries).toHaveLength(FEED_SESSION_BATCH_SIZE);
    const cursor = encodeFeedCursor({ kind: 's', sessionId, section: 'cars', offset: FEED_SESSION_BATCH_SIZE });
    const next = await home({ query: { cursor, limit: 30 } });
    expect(next.items.length).toBeGreaterThan(0);
    const keys = (store.sessions.get(sessionId)?.entries ?? []).map((e) => e.key);
    expect(keys.length).toBeGreaterThan(FEED_SESSION_BATCH_SIZE);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('reads the pool viewers share for the first batch, also when modules took cards out of it', async () => {
    const { home, table } = homeWorld(homeAds());
    const page = await home();
    expect(moduleIds(page.modules).quickPicks).not.toHaveLength(0);
    expect(table.topByScore).toHaveBeenCalledWith('ads', null, CANDIDATE_POOLS.topGlobal);
    expect(table.globalAfter).not.toHaveBeenCalled();
  });

  it('answers 410 for an expired session and INVALID_CURSOR for another viewer, section or a bad cursor', async () => {
    const { home, store } = homeWorld(cars(30));
    const first = await home({ query: { section: 'cars', limit: 10 } });
    const cursor = first.nextCursor ?? undefined;
    await expect(home({ userId: 'someone-else', query: { cursor } })).rejects.toBeInstanceOf(InvalidFeedCursorException);
    await expect(home({ query: { cursor, section: 'parts' } })).rejects.toBeInstanceOf(InvalidFeedCursorException);
    await expect(home({ query: { cursor: 'not-a-cursor' } })).rejects.toBeInstanceOf(InvalidFeedCursorException);
    store.sessions.clear();
    await expect(home({ query: { cursor } })).rejects.toBeInstanceOf(FeedSessionExpiredException);
  });

  it('serves the global order with a keyset cursor when Redis is down (plan 4.6)', async () => {
    const { home, store, interests } = homeWorld(cars(25));
    store.available = false;
    const pages = await allPages(home, { userId: null, query: { section: 'cars', limit: 10 } });
    expect(pages.map((page) => page.items.length)).toEqual([10, 10, 5]);
    expect(pages.every((page) => page.sessionId === null && !page.personalized)).toBe(true);
    expect(pages.flatMap((page) => page.items).every((item) => item.layout === 'small')).toBe(true);
    expect(listIds(pages)).toEqual(several(25, (n) => `cars-${n}`));
    expect(interests.profile).not.toHaveBeenCalled();
  });

  it('keeps the cards of the modules out of the list, on every page', async () => {
    const { home } = homeWorld(homeAds(), { engaged: ['cars-3', 'parts-2'] });
    const pages = await allPages(home, { query: { limit: 10 } });
    const { nearbyServices, quickPicks } = moduleIds(pages[0].modules);
    expect(nearbyServices).toHaveLength(5);
    expect(quickPicks).toHaveLength(10);
    expect(listIds(pages).filter((id) => [...nearbyServices, ...quickPicks].includes(id))).toEqual([]);
    expect(pages.slice(1).map((page) => page.modules)).toEqual(pages.slice(1).map(() => null));
  });

  it('sends the modules when Redis is down too, with their cards out of that page', async () => {
    const { home, store } = homeWorld(homeAds());
    store.available = false;
    const page = await home();
    const { nearbyServices, quickPicks, operators } = moduleIds(page.modules);
    expect(operators).toHaveLength(3);
    expect(page.items).toHaveLength(20);
    expect(idsOf(page.items).filter((id) => [...nearbyServices, ...quickPicks].includes(id))).toEqual([]);
  });

  it('keeps operators out of the "all" list, and in it for the old contract', async () => {
    const { home, legacyHome } = homeWorld(homeAds());
    const isOperator = (id: string) => id.startsWith('operators-');
    expect(listIds(await allPages(home, {})).filter(isOperator)).toEqual([]);
    expect(idsOf(await home({ query: { section: 'operators' } }).then((page) => page.items))).toHaveLength(3);
    const old = await legacyHome();
    expect(old.items.flatMap((item) => (item.kind === 'card' ? [item.id] : [])).filter(isOperator)).toHaveLength(3);
  });

  it('gives a favourite section a pool of its own, but not operators', async () => {
    const taste = new Map([['operators', 1], ['parts', 0.8], ['cars', 0.5]]);
    const profile = { section: taste, sub: new Map(), priceBand: new Map(), topSections: [...taste.keys()] };
    const { home, table } = homeWorld(homeAds(), { profile });
    const page = await home();
    expect(page.personalized).toBe(true);
    const ownPools = table.topByScore.mock.calls.filter(([, , take]) => take === CANDIDATE_POOLS.topPerFavoriteSection);
    expect(ownPools.map(([scope, governorate]) => [scope, governorate])).toEqual(
      expect.arrayContaining([['parts', null], ['cars', null]]),
    );
    expect(ownPools.map(([scope]) => scope)).not.toContain('operators');
  });

  it('says the phone is outside the service area on every page, with and without a session', async () => {
    const { home, store } = homeWorld(homeAds(), { location: { ...IN_MUSCAT, outsideServiceArea: true } });
    const first = await home();
    const next = await home({ query: { cursor: first.nextCursor ?? undefined } });
    store.available = false;
    const withoutSession = await home();
    for (const page of [first, next, withoutSession]) expect(page.location.outsideServiceArea).toBe(true);
  });

  it('marks the favourites of the signed-in viewer', async () => {
    const { home } = homeWorld(cars(12), { favorites: ['cars-3'] });
    const page = await home({ userId: 's1', query: { section: 'cars', limit: 12 } });
    expect(idsOf(page.items.filter((item) => item.card.isFavorite === true))).toEqual(['cars-3']);
  });

  describe('for someone who has ads of their own', () => {
    const OWNER = 'owner-1';
    /** The home with the first ad of every section theirs, busy ones and a connected operator among them. */
    const withOwnAds = () => {
      const ads = homeAds().map((ad) =>
        ad.candidate.entityId.endsWith('-1') ? { ...ad, candidate: { ...ad.candidate, sellerId: OWNER } } : ad,
      );
      return homeWorld(ads, {
        engaged: ['cars-1', 'cars-3'],
        live: { [OWNER]: { isOnline: true, averageRating: 4.8, reviewCount: 12 } },
      });
    };
    const isTheirs = (id: string) => id.endsWith('-1');
    const everyIdOf = (pages: readonly HomeFeedResponse[]) => [
      ...listIds(pages),
      ...Object.values(moduleIds(pages[0].modules)).flat(),
    ];

    it.each([['with a session', true], ['when Redis is down', false]])(
      'shows none of them to their owner and all of them to everyone else, %s',
      async (_when, hasSessions) => {
        const { home, store } = withOwnAds();
        store.available = hasSessions;
        const read = async (userId: string | null) => everyIdOf(await allPages(home, { userId, query: { limit: 10 } }));
        const theirs = ['buses-1', 'cars-1', 'equipment-1', 'operators-1', 'parts-1', 'services-1'];

        expect((await read(OWNER)).filter(isTheirs)).toEqual([]);
        expect([...new Set((await read('viewer-1')).filter(isTheirs))].sort()).toEqual(theirs);
        expect([...new Set((await read(null)).filter(isTheirs))].sort()).toEqual(theirs);
      },
    );

    it('does not count the owner among the operators connected now', async () => {
      const { home } = withOwnAds();
      expect((await home({ userId: OWNER })).modules?.operatorsOnline).toBe(0);
      expect((await home()).modules?.operatorsOnline).toBe(1);
    });

    it('leaves them out of one section, and out of the home of an app on the old contract', async () => {
      const { home, legacyHome } = withOwnAds();
      expect(idsOf((await home({ userId: OWNER, query: { section: 'operators' } })).items)).toEqual(['operators-2', 'operators-3']);
      const oldHomeOf = async (userId: string) => JSON.stringify((await legacyHome({ userId })).items);
      const theirId = /"id":"[a-z]+-1"/;
      expect(await oldHomeOf('viewer-1')).toMatch(theirId);
      expect(await oldHomeOf(OWNER)).not.toMatch(theirId);
    });

    it('leaves them out of a session made before the rule', async () => {
      const { home, store } = withOwnAds();
      const first = await home({ userId: OWNER, query: { limit: 10 } });
      store.sessions.get(first.sessionId ?? '')?.entries.splice(10, 0, { key: `${ENTITY_TYPES.LISTING}:cars-1`, layout: 'large' });
      const next = await home({ userId: OWNER, query: { cursor: first.nextCursor ?? undefined, limit: 10 } });
      expect(next.items).toHaveLength(10);
      expect(idsOf(next.items)).not.toContain('cars-1');
    });

    it('still fills the page when Redis is down and the best ads are all theirs', async () => {
      const best = several(40, (n) => feedAd(ENTITY_TYPES.LISTING, n, { sellerId: OWNER, baseScore: 0.9 }));
      const others = several(30, (n) => feedAd(ENTITY_TYPES.BUS_LISTING, n, { baseScore: 0.5 - n / 1000 }));
      const { home, store } = homeWorld([...best, ...others]);
      store.available = false;
      const page = await home({ userId: OWNER, query: { limit: 10 } });
      expect(page.items).toHaveLength(10);
    });
  });

  it('gives a guest no favourites and a device session nobody else can read', async () => {
    const { home, table } = homeWorld(cars(20));
    const page = await home({ userId: null, deviceId: '0f8fad5b-d9cb-469f-a165-70867728950e', query: { section: 'cars', limit: 10 } });
    expect(table.favorites).not.toHaveBeenCalled();
    await expect(home({ userId: null, query: { cursor: page.nextCursor ?? undefined } })).rejects.toBeInstanceOf(
      InvalidFeedCursorException,
    );
  });

  it('gives a new ad its slot inside one section', async () => {
    const fresh = feedAd(ENTITY_TYPES.LISTING, 99, { baseScore: 0.01, publishedAt: new Date(HOME_NOW.getTime() - 3_600_000) });
    const { home } = homeWorld([...cars(30), fresh]);
    const page = await home({ query: { section: 'cars' } });
    expect(idsOf(page.items).indexOf('cars-99')).toBe(9);
  });
});
