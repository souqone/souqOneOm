import { decodeFeedCursor, encodeFeedCursor, FeedCursor } from './feed-cursor';
import { pageEnd, SessionLayout } from './feed-page';
import { FeedSessionExpiredException, InvalidFeedCursorException } from './feed-session.errors';
import { decodeEntry, encodeEntry, FeedSessionStore, viewerTag } from './feed-session.store';

describe('home feed cursor', () => {
  const session: FeedCursor = { kind: 's', sessionId: 'AbCdEfGhIjKlMnOpQrStUv', section: 'cars', offset: 40 };
  const global: FeedCursor = { kind: 'g', section: 'all', score: 0.7342, key: 'CAR_LISTING:ck123abc' };

  it('reads back what it writes', () => {
    expect(decodeFeedCursor(encodeFeedCursor(session))).toEqual(session);
    expect(decodeFeedCursor(encodeFeedCursor(global))).toEqual(global);
  });

  it('is URL safe', () => {
    expect(encodeFeedCursor(session)).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it.each([
    ['empty', ''],
    ['not a string', 42],
    ['not base64url', 'abc+/='],
    ['not json', Buffer.from('nope').toString('base64url')],
    ['an array', Buffer.from('[1]').toString('base64url')],
    ['another version', Buffer.from(JSON.stringify({ v: 2, k: 's', i: 'AbCdEfGhIjKlMnOpQrStUv', c: 'all', o: 0 })).toString('base64url')],
    ['an unknown tab', Buffer.from(JSON.stringify({ v: 1, k: 's', i: 'AbCdEfGhIjKlMnOpQrStUv', c: 'jobs', o: 0 })).toString('base64url')],
    ['a negative offset', Buffer.from(JSON.stringify({ v: 1, k: 's', i: 'AbCdEfGhIjKlMnOpQrStUv', c: 'all', o: -1 })).toString('base64url')],
    ['a fractional offset', Buffer.from(JSON.stringify({ v: 1, k: 's', i: 'AbCdEfGhIjKlMnOpQrStUv', c: 'all', o: 1.5 })).toString('base64url')],
    ['a short session id', Buffer.from(JSON.stringify({ v: 1, k: 's', i: 'abc', c: 'all', o: 0 })).toString('base64url')],
    ['a session id with odd characters', Buffer.from(JSON.stringify({ v: 1, k: 's', i: 'AbCdEfGh:IjKlMnOp*rStUv', c: 'all', o: 0 })).toString('base64url')],
    ['a bad keyset key', Buffer.from(JSON.stringify({ v: 1, k: 'g', c: 'all', s: 1, y: 'x' })).toString('base64url')],
    ['a non-number score', Buffer.from(JSON.stringify({ v: 1, k: 'g', c: 'all', s: 'NaN', y: 'CAR_LISTING:a' })).toString('base64url')],
    ['an unknown kind', Buffer.from(JSON.stringify({ v: 1, k: 'x', c: 'all' })).toString('base64url')],
    ['too long', 'A'.repeat(600)],
  ])('refuses %s', (_label, raw) => {
    expect(decodeFeedCursor(raw)).toBeNull();
  });
});

describe('home feed page cut', () => {
  const L = 'large' as SessionLayout;
  const S = 'small' as SessionLayout;
  // Blocks as arrangeFeed builds them: large + 4 small.
  const stream: SessionLayout[] = [L, S, S, S, S, L, S, S, S, S, L, S, S, S, S];

  it('keeps the plain cut when it ends on a whole pair', () => {
    expect(pageEnd(stream, 0, 5, false)).toBe(5);
    expect(pageEnd(stream, 0, 3, false)).toBe(3);
  });

  it('stops one card early instead of leaving a small card alone', () => {
    expect(pageEnd(stream, 0, 4, false)).toBe(3);
    expect(pageEnd(stream, 0, 7, false)).toBe(6);
  });

  it('keeps every page starting on a whole pair', () => {
    for (const limit of [3, 4, 5, 6, 7]) {
      let offset = 0;
      while (offset < stream.length) {
        const end = pageEnd(stream, offset, limit, true);
        expect(end).toBeGreaterThan(offset);
        // Count smalls since the last large up to offset: must be even.
        let run = 0;
        for (let i = 0; i < offset; i++) run = stream[i] === 'small' ? run + 1 : 0;
        expect(run % 2).toBe(0);
        offset = end;
      }
    }
  });

  it('waits for the next batch rather than cut a pair at the end of a batch', () => {
    const batch: SessionLayout[] = [L, S, S, S];
    expect(pageEnd(batch, 0, 20, false)).toBe(3);
  });

  it('lets the very last page end on a single small card', () => {
    const last: SessionLayout[] = [L, S, S, S];
    expect(pageEnd(last, 0, 20, true)).toBe(4);
  });

  it('returns the offset when nothing is left', () => {
    expect(pageEnd(stream, stream.length, 20, true)).toBe(stream.length);
  });
});

describe('home feed session encoding', () => {
  it('round-trips entries and refuses broken ones', () => {
    expect(decodeEntry(encodeEntry({ key: 'CAR_LISTING:a1', layout: 'large' }))).toEqual({ key: 'CAR_LISTING:a1', layout: 'large' });
    expect(decodeEntry(encodeEntry({ key: 'PART:b|2', layout: 'small' }))).toEqual({ key: 'PART:b|2', layout: 'small' });
    expect(decodeEntry('X|CAR_LISTING:a')).toBeNull();
    expect(decodeEntry('L|')).toBeNull();
    expect(decodeEntry('CAR_LISTING:a')).toBeNull();
  });

  it('tags viewers so a user, a device and a guest never share a session', () => {
    expect(viewerTag({ kind: 'user', id: 'u1' })).toBe('u:u1');
    expect(viewerTag({ kind: 'device', id: 'u1' })).toBe('d:u1');
    expect(viewerTag({ kind: 'anonymous' })).toBe('a');
  });

  it('keeps both keys of a session in one Redis hash slot', () => {
    const k = FeedSessionStore.keys('abc');
    expect(k.items).toBe('home:feed:s:{abc}:items');
    expect(k.meta).toBe('home:feed:s:{abc}:meta');
    expect(FeedSessionStore.newId()).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it('builds the contract error bodies', () => {
    expect(new InvalidFeedCursorException().getStatus()).toBe(400);
    expect(new InvalidFeedCursorException().getResponse()).toMatchObject({ code: 'INVALID_CURSOR' });
    expect(new FeedSessionExpiredException().getStatus()).toBe(410);
    expect(new FeedSessionExpiredException().getResponse()).toMatchObject({ code: 'FEED_SESSION_EXPIRED' });
  });

  it('reports Redis as unavailable without throwing when the client is not ready', async () => {
    const store = new FeedSessionStore({ getClient: () => ({ status: 'reconnecting' }) } as never);
    expect(store.isAvailable()).toBe(false);
    expect(await store.open('abc', { kind: 'anonymous' })).toEqual({ status: 'unavailable' });
    expect(
      await store.create({
        viewer: { kind: 'anonymous' },
        section: 'all',
        location: null,
        state: null,
        entries: [],
        exhausted: true,
        personalized: false,
        weightsVersion: 'v',
      }),
    ).toBeNull();
    expect(await store.readEntries('abc', 0, 10)).toBeNull();
    expect(await store.appendBatch('abc', 0, [], null, true)).toBe('unavailable');
  });
});
