import { readdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { Logger } from '@nestjs/common';
import { homeAds, HOME_FIXTURE_OPTIONS, homeWorld } from '../../../test/helpers/home-feed-world';
import { HomeFeedResponse } from './home-feed.contract';

/**
 * Contract fixtures for the mobile app: whole home responses, from the real services over an
 * in-memory table. The mobile CI reads the same files, so a field renamed or removed here fails
 * this spec first and the mobile tests next.
 *
 * After an intended change:
 *   UPDATE_CONTRACT_FIXTURES=1 npx jest src/home-feed/api/home-feed.contract-v2.spec.ts
 */
const FIXTURES_DIR = join(__dirname, '..', '..', '..', 'contract-fixtures', 'home-feed');
const UPDATE = process.env.UPDATE_CONTRACT_FIXTURES === '1';

const world = () => homeWorld(homeAds(), HOME_FIXTURE_OPTIONS);

const RESPONSES: Record<string, () => Promise<HomeFeedResponse>> = {
  'first-page-all': () => world().home(),
  'first-page-cars': () => world().home({ query: { section: 'cars' } }),
  'first-page-operators': () => world().home({ query: { section: 'operators' } }),
  'next-page': async () => {
    const { home } = world();
    const first = await home();
    return home({ query: { cursor: first.nextCursor ?? undefined } });
  },
  empty: () => homeWorld([]).home(),
  guest: () => world().home({ userId: null }),
  'redis-down': () => {
    const { store, home } = world();
    store.available = false;
    return home();
  },
};

describe('home feed contract fixtures', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each(Object.keys(RESPONSES))('%s: the committed file is what the server sends', async (name) => {
    const response = await RESPONSES[name]();

    const file = join(FIXTURES_DIR, `${name}.json`);
    const sent = `${JSON.stringify(response, null, 2)}\n`;
    if (UPDATE) writeFileSync(file, sent);
    expect(sent).toBe(readFileSync(file, 'utf8'));
  });

  it('the folder holds these files and no other', () => {
    expect(readdirSync(FIXTURES_DIR).sort()).toEqual(Object.keys(RESPONSES).map((name) => `${name}.json`).sort());
  });

  it('sends cards only, with no exact place and no resized photo', async () => {
    const page = await world().home();

    const { nearbyServices, quickPicks, operators } = page.modules ?? { nearbyServices: [], quickPicks: [], operators: [] };
    const modules = [...nearbyServices, ...quickPicks, ...operators];
    expect(modules.length).toBeGreaterThan(0);
    expect(new Set(page.items.map((item) => item.kind))).toEqual(new Set(['card']));
    for (const { card } of [...modules, ...page.items]) {
      expect(Object.keys(card)).not.toEqual(expect.arrayContaining([expect.stringMatching(/^(latitude|longitude|address)$/)]));
      expect(JSON.stringify([card.images, card.profileImageUrl])).not.toMatch(/w_\d+/);
    }
  });
});
