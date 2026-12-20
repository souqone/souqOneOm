import Redis from 'ioredis';
import { FEED_SESSION_MAX_ENTRIES, FEED_SESSION_TTL_SECONDS } from './feed-session.constants';
import { FeedSessionEntry, FeedSessionStore, NewFeedSession } from './feed-session.store';
import { requireRedisTestUrl } from '../../test-support/real-services';

/**
 * Runs with npm run test:db against the real Redis in REDIS_TEST_URL, for
 * example redis://localhost:6379/15, like the database specs. Uses its own db index and flushes it.
 */
const url = requireRedisTestUrl('feed-session.redis.spec.ts');

function entries(n: number, from = 0): FeedSessionEntry[] {
  return Array.from({ length: n }, (_, i) => ({
    key: `CAR_LISTING:c${from + i}`,
    layout: (from + i) % 5 === 0 ? 'large' : 'small',
  }));
}

describe('feed session store on real Redis', () => {
  let client: Redis;
  let store: FeedSessionStore;

  const base: NewFeedSession<{ n: number }> = {
    viewer: { kind: 'user', id: 'user-1' },
    section: 'cars',
    location: { source: 'governorate', governorateId: 3 },
    state: { n: 1 },
    entries: entries(12),
    exhausted: false,
    personalized: true,
    weightsVersion: '2026-12-13.1',
  };

  beforeAll(async () => {
    client = new Redis(url as string, { lazyConnect: true, maxRetriesPerRequest: 1 });
    await client.connect();
    await client.flushdb();
    store = new FeedSessionStore({ getClient: () => client } as never);
  });

  afterAll(async () => {
    await client.flushdb();
    await client.quit();
  });

  it('creates a session, opens it for its viewer and reads pages by offset', async () => {
    const id = (await store.create(base)) as string;
    expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/);

    const open = await store.open<{ n: number }>(id, { kind: 'user', id: 'user-1' });
    expect(open.status).toBe('ok');
    if (open.status !== 'ok') return;
    expect(open.session).toMatchObject({
      section: 'cars',
      location: { source: 'governorate', governorateId: 3 },
      state: { n: 1 },
      exhausted: false,
      personalized: true,
      weightsVersion: '2026-12-13.1',
      length: 12,
    });

    expect(await store.readEntries(id, 0, 5)).toEqual(entries(5));
    expect(await store.readEntries(id, 10, 5)).toEqual(entries(2, 10));
    expect(await store.readEntries(id, 12, 5)).toEqual([]);
  });

  it('tells another viewer apart from a missing session', async () => {
    const id = (await store.create(base)) as string;
    expect((await store.open(id, { kind: 'user', id: 'user-2' })).status).toBe('wrong_viewer');
    expect((await store.open(id, { kind: 'device', id: 'user-1' })).status).toBe('wrong_viewer');
    expect((await store.open('ZZZZZZZZZZZZZZZZZZZZZZ', { kind: 'user', id: 'user-1' })).status).toBe('expired');
  });

  it('expires 30 minutes after the last use, and each read pushes that back', async () => {
    const id = (await store.create(base)) as string;
    const { items, meta } = FeedSessionStore.keys(id);
    await client.expire(meta, 5);
    await client.expire(items, 5);
    await store.open(id, { kind: 'user', id: 'user-1' });
    expect(await client.ttl(meta)).toBeGreaterThan(FEED_SESSION_TTL_SECONDS - 5);
    expect(await client.ttl(items)).toBeGreaterThan(FEED_SESSION_TTL_SECONDS - 5);

    await client.del(meta, items);
    expect((await store.open(id, { kind: 'user', id: 'user-1' })).status).toBe('expired');
  });

  it('adds the next batch once, even when two pages ask at the same time (G20)', async () => {
    const id = (await store.create(base)) as string;
    const [a, b] = await Promise.all([
      store.appendBatch(id, 12, entries(4, 12), { n: 2 }, false),
      store.appendBatch(id, 12, entries(4, 100), { n: 3 }, false),
    ]);
    expect([a, b].sort()).toEqual(['appended', 'conflict']);

    const open = await store.open<{ n: number }>(id, { kind: 'user', id: 'user-1' });
    if (open.status !== 'ok') throw new Error('expected ok');
    expect(open.session.length).toBe(16);
    expect([2, 3]).toContain(open.session.state.n);

    const keys = (await store.readAllKeys(id)) as Set<string>;
    expect(keys.size).toBe(16);
    expect(keys.has('CAR_LISTING:c0')).toBe(true);
  });

  it('marks the session ended when the ranking has nothing more', async () => {
    const id = (await store.create(base)) as string;
    expect(await store.appendBatch(id, 12, [], { n: 9 }, true)).toBe('appended');
    const open = await store.open<{ n: number }>(id, { kind: 'user', id: 'user-1' });
    if (open.status !== 'ok') throw new Error('expected ok');
    expect(open.session).toMatchObject({ exhausted: true, length: 12, state: { n: 9 } });
  });

  it('refuses to add to a session that is gone', async () => {
    expect(await store.appendBatch('ZZZZZZZZZZZZZZZZZZZZZZ', 0, entries(2), null, false)).toBe('expired');
  });

  it('keeps an empty first page as a real, ended session', async () => {
    const id = (await store.create({ ...base, entries: [], exhausted: true })) as string;
    const open = await store.open(id, { kind: 'user', id: 'user-1' });
    expect(open).toMatchObject({ status: 'ok', session: { length: 0, exhausted: true } });
  });

  it('stops a session at the safety cap', async () => {
    const id = (await store.create(base)) as string;
    const result = await store.appendBatch(id, 12, entries(FEED_SESSION_MAX_ENTRIES, 12), null, false);
    expect(result).toBe('appended');
    const open = await store.open(id, { kind: 'user', id: 'user-1' });
    expect(open).toMatchObject({ status: 'ok', session: { length: FEED_SESSION_MAX_ENTRIES, exhausted: true } });
  });

  it('drops a session for pull to refresh', async () => {
    const id = (await store.create(base)) as string;
    await store.drop(id);
    expect((await store.open(id, { kind: 'user', id: 'user-1' })).status).toBe('expired');
  });
});
