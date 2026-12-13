import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ENTITY_TYPES } from '../../common/constants/entity-types.constants';
import { EMPTY_PROFILE, RankCandidate } from '../ranking/feed-personalization';
import { decodeFeedCursor, encodeFeedCursor } from '../session/feed-cursor';
import { FeedSessionExpiredException, InvalidFeedCursorException } from '../session/feed-session.errors';
import {
  AppendResult,
  FeedSessionEntry,
  FeedSessionLookup,
  FeedSessionMeta,
  FeedSessionStore,
  FeedViewer,
  NewFeedSession,
  viewerTag,
} from '../session/feed-session.store';
import { UserBlocksService } from '../../moderation/user-blocks.service';
import { RedisService } from '../../redis/redis.service';
import { EntityRef, FeedCandidatesRepository, refKey } from './feed-candidates.repository';
import { FeedInterestsService } from './feed-interests.service';
import { FeedLocationService } from './feed-location.service';
import { FeedCardItem, FeedStripItem, HomeFeedResponse } from './home-feed.contract';
import { readDeviceIdHeader as readDeviceId } from '../../common/utils/device-id';
import { HomeFeedService, indexAfterRows } from './home-feed.service';

const NOW = new Date('2026-12-13T12:00:00Z');
const OLD = new Date('2026-12-01T12:00:00Z');

/** In-memory stand-in for the Redis session store, same contract. */
class FakeStore {
  available = true;
  private seq = 0;
  sessions = new Map<string, { viewer: string; meta: Omit<FeedSessionMeta<unknown>, 'length'>; entries: FeedSessionEntry[] }>();
  isAvailable() {
    return this.available;
  }
  async create<S>(input: NewFeedSession<S>): Promise<string | null> {
    if (!this.available) return null;
    const id = `session_${String(++this.seq).padStart(12, '0')}`;
    this.sessions.set(id, {
      viewer: viewerTag(input.viewer),
      entries: [...input.entries],
      meta: {
        id,
        section: input.section,
        location: JSON.parse(JSON.stringify(input.location)),
        state: JSON.parse(JSON.stringify(input.state)),
        exhausted: input.exhausted,
        personalized: input.personalized,
        weightsVersion: input.weightsVersion,
        createdAt: NOW.toISOString(),
      },
    });
    return id;
  }
  async open<S>(id: string, viewer: FeedViewer): Promise<FeedSessionLookup<S>> {
    if (!this.available) return { status: 'unavailable' };
    const s = this.sessions.get(id);
    if (!s) return { status: 'expired' };
    if (s.viewer !== viewerTag(viewer)) return { status: 'wrong_viewer' };
    return { status: 'ok', session: { ...(s.meta as FeedSessionMeta<S>), length: s.entries.length } };
  }
  async readEntries(id: string, offset: number, count: number) {
    const s = this.sessions.get(id);
    return s ? s.entries.slice(offset, offset + count) : null;
  }
  async readAllKeys(id: string) {
    const s = this.sessions.get(id);
    return s ? new Set(s.entries.map((e) => e.key)) : null;
  }
  async appendBatch<S>(id: string, expected: number, entries: FeedSessionEntry[], state: S, exhausted: boolean): Promise<AppendResult> {
    const s = this.sessions.get(id);
    if (!s) return 'expired';
    if (s.entries.length !== expected) return 'conflict';
    s.entries.push(...entries);
    s.meta.state = JSON.parse(JSON.stringify(state));
    s.meta.exhausted = exhausted;
    return 'appended';
  }
}

const SECTION_OF: Record<string, string> = {
  [ENTITY_TYPES.LISTING]: 'cars',
  [ENTITY_TYPES.CAR_SERVICE]: 'services',
  [ENTITY_TYPES.SPARE_PART]: 'parts',
  [ENTITY_TYPES.OPERATOR_LISTING]: 'operators',
};

function cand(entityType: string, n: number, over: Partial<RankCandidate> = {}): RankCandidate {
  return {
    key: `${entityType}:${n}`,
    entityType: entityType as RankCandidate['entityType'],
    entityId: String(n),
    sellerId: `seller-${n}`,
    section: SECTION_OF[entityType],
    subKey: null,
    modelKey: null,
    governorateId: 1,
    wilayaId: 11,
    latitude: null,
    longitude: null,
    price: 100,
    imageCount: 1,
    publishedAt: OLD,
    qualityScore: 0.2,
    baseScore: 1000 - n,
    freshSlotEligible: false,
    ...over,
  };
}

/** A FeedItem table in memory behind the repository methods the service uses. */
function makeRepo(all: RankCandidate[]) {
  const hidden = new Set<string>();
  const byScore = () => [...all].sort((a, b) => b.baseScore - a.baseScore || a.key.localeCompare(b.key));
  const inSection = (s: string | null) => (c: RankCandidate) => s === null || c.section === s;
  return {
    hidden,
    topByScore: jest.fn(async (s: string | null, gov: number | null, take: number) =>
      byScore().filter(inSection(s)).filter((c) => gov === null || c.governorateId === gov).slice(0, take),
    ),
    newest: jest.fn(async () => []),
    nearbyServices: jest.fn(async (_gov: number | null, _p: unknown, take: number) =>
      byScore().filter((c) => c.section === 'services').slice(0, take),
    ),
    quickPicks: jest.fn(async () => [] as RankCandidate[]),
    globalAfter: jest.fn(async (s: string | null, after: { score: number; key: string } | null, take: number) => {
      const list = byScore().filter(inSection(s));
      const start = after ? list.findIndex((c) => c.key === after.key) + 1 : 0;
      return list.slice(start, start + take);
    }),
    trustedNewSellers: jest.fn(async () => new Set<string>()),
    cards: jest.fn(async (refs: EntityRef[]) => {
      const out = new Map<string, { sellerId: string; card: Record<string, unknown> }>();
      for (const r of refs) {
        const c = all.find((x) => x.key === refKey(r));
        if (c) {
          out.set(c.key, {
            sellerId: c.sellerId,
            card: { id: c.entityId, images: [{ url: 'https://res.cloudinary.com/x/image/upload/v1/a.jpg' }], profileImageUrl: null },
          });
        }
      }
      return out;
    }),
    visibleNow: jest.fn(async (refs: EntityRef[]) => new Set(refs.map(refKey).filter((k) => !hidden.has(k)))),
    favorites: jest.fn(async () => new Set<string>()),
  };
}

const LOCATION = {
  source: 'profile' as const,
  governorateId: 1,
  governorateName: 'مسقط',
  wilayaId: null,
  wilayaName: null,
  point: null,
};

function setup(all: RankCandidate[], opts: { blocked?: string[] } = {}) {
  const store = new FakeStore();
  const repo = makeRepo(all);
  const locations = { resolve: jest.fn(async () => LOCATION) };
  const interests = { profile: jest.fn(async () => ({ profile: EMPTY_PROFILE, enabled: true })) };
  const redis = { getOnlineUserIds: jest.fn(async () => new Set<string>()) };
  const blocks = { getBlockedIdsByBlocker: jest.fn(async () => opts.blocked ?? []) };
  const service = new HomeFeedService(
    store as unknown as FeedSessionStore,
    repo as unknown as FeedCandidatesRepository,
    locations as unknown as FeedLocationService,
    interests as unknown as FeedInterestsService,
    redis as unknown as RedisService,
    blocks as unknown as UserBlocksService,
  );
  return { service, store, repo, interests };
}

function cardKeys(res: HomeFeedResponse): string[] {
  return res.items.filter((i): i is FeedCardItem => i.kind === 'card').map((i) => i.key);
}

describe('HomeFeedService', () => {
  const env = process.env;
  beforeEach(() => {
    process.env = { ...env, HOME_FEED_V2_ENABLED: 'true' };
  });
  afterAll(() => {
    process.env = env;
  });

  it('answers 404 HOME_FEED_DISABLED while the flag is off', async () => {
    process.env = { ...env };
    const { service } = setup([cand(ENTITY_TYPES.LISTING, 1)]);
    await expect(service.getFeed({ userId: 'u1', deviceId: null, query: {}, now: NOW })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('opens for an allowlisted account only', () => {
    process.env = { ...env, HOME_FEED_V2_ALLOWLIST: 'owner-1, owner-2' };
    const { service } = setup([]);
    expect(service.isEnabledFor('owner-2')).toBe(true);
    expect(service.isEnabledFor('someone')).toBe(false);
    expect(service.isEnabledFor(null)).toBe(false);
  });

  it('serves the first page from a new session with contract keys and a session cursor', async () => {
    const all = Array.from({ length: 40 }, (_, i) => cand(ENTITY_TYPES.LISTING, i + 1));
    const { service, store } = setup(all);
    const res = await service.getFeed({ userId: 'u1', deviceId: null, query: { section: 'cars', limit: 10 }, now: NOW });
    expect(res.contractVersion).toBe(1);
    expect(res.sessionId).toMatch(/^session_/);
    expect(res.section).toBe('cars');
    expect(res.items.length).toBeGreaterThan(0);
    expect(res.items.length).toBeLessThanOrEqual(10);
    for (const k of cardKeys(res)) expect(k).toMatch(/^CAR:\d+$/);
    expect(res.hasMore).toBe(true);
    const cursor = decodeFeedCursor(res.nextCursor as string);
    expect(cursor).toMatchObject({ kind: 's', sessionId: res.sessionId, section: 'cars' });
    expect(store.sessions.size).toBe(1);
  });

  it('never repeats a card across pages, and walks the whole session to the end', async () => {
    const all = Array.from({ length: 45 }, (_, i) => cand(ENTITY_TYPES.LISTING, i + 1, { sellerId: `s${i % 9}` }));
    const { service } = setup(all);
    const seen: string[] = [];
    let res = await service.getFeed({ userId: 'u1', deviceId: null, query: { section: 'cars', limit: 10 }, now: NOW });
    seen.push(...cardKeys(res));
    let pages = 1;
    while (res.hasMore && pages < 20) {
      res = await service.getFeed({ userId: 'u1', deviceId: null, query: { cursor: res.nextCursor as string, limit: 10 }, now: NOW });
      seen.push(...cardKeys(res));
      pages++;
    }
    expect(res.hasMore).toBe(false);
    expect(res.nextCursor).toBeNull();
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBe(45);
  });

  it('keeps small cards in pairs on every page but the last', async () => {
    const all = Array.from({ length: 31 }, (_, i) => cand(ENTITY_TYPES.LISTING, i + 1, { sellerId: `s${i % 7}` }));
    const { service } = setup(all);
    let res = await service.getFeed({ userId: null, deviceId: null, query: { section: 'cars', limit: 11 }, now: NOW });
    for (let guard = 0; guard < 10; guard++) {
      if (res.hasMore) {
        let run = 0;
        for (const i of res.items) run = i.kind === 'card' && i.layout === 'small' ? run + 1 : 0;
        expect(run % 2).toBe(0);
      }
      if (!res.hasMore) break;
      res = await service.getFeed({ userId: null, deviceId: null, query: { cursor: res.nextCursor as string, limit: 11 }, now: NOW });
    }
  });

  it('drops blocked sellers (G11) and listings hidden since the session was made (G12)', async () => {
    const all = Array.from({ length: 30 }, (_, i) => cand(ENTITY_TYPES.LISTING, i + 1));
    const { service, repo } = setup(all, { blocked: ['seller-2'] });
    const first = await service.getFeed({ userId: 'u1', deviceId: null, query: { section: 'cars', limit: 10 }, now: NOW });
    expect(cardKeys(first)).not.toContain('CAR:2');
    repo.hidden.add(`${ENTITY_TYPES.LISTING}:25`);
    const seen = [...cardKeys(first)];
    let res = first;
    while (res.hasMore) {
      res = await service.getFeed({ userId: 'u1', deviceId: null, query: { cursor: res.nextCursor as string, limit: 10 }, now: NOW });
      seen.push(...cardKeys(res));
    }
    expect(seen).not.toContain('CAR:2');
    expect(seen).not.toContain('CAR:25');
  });

  it('adds the next batch without anything already shown when the session runs out (G20)', async () => {
    const all = Array.from({ length: 650 }, (_, i) => cand(ENTITY_TYPES.LISTING, i + 1, { sellerId: `s${i % 50}` }));
    const { service, store } = setup(all);
    const first = await service.getFeed({ userId: 'u1', deviceId: null, query: { section: 'cars', limit: 30 }, now: NOW });
    const session = store.sessions.get(first.sessionId as string)!;
    expect(session.entries.length).toBe(300);
    expect(session.meta.exhausted).toBe(false);
    const cursor = encodeFeedCursor({ kind: 's', sessionId: first.sessionId as string, section: 'cars', offset: 300 });
    const next = await service.getFeed({ userId: 'u1', deviceId: null, query: { cursor, limit: 30 }, now: NOW });
    expect(next.items.length).toBeGreaterThan(0);
    const keys = session.entries.map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBeGreaterThan(300);
  });

  it('answers 410 for an expired session and INVALID_CURSOR for another viewer, section or a bad cursor', async () => {
    const all = Array.from({ length: 30 }, (_, i) => cand(ENTITY_TYPES.LISTING, i + 1));
    const { service, store } = setup(all);
    const first = await service.getFeed({ userId: 'u1', deviceId: null, query: { section: 'cars', limit: 10 }, now: NOW });
    const cursor = first.nextCursor as string;
    await expect(service.getFeed({ userId: 'u2', deviceId: null, query: { cursor }, now: NOW })).rejects.toBeInstanceOf(
      InvalidFeedCursorException,
    );
    await expect(
      service.getFeed({ userId: 'u1', deviceId: null, query: { cursor, section: 'parts' }, now: NOW }),
    ).rejects.toBeInstanceOf(InvalidFeedCursorException);
    await expect(
      service.getFeed({ userId: 'u1', deviceId: null, query: { cursor: 'not-a-cursor' }, now: NOW }),
    ).rejects.toBeInstanceOf(InvalidFeedCursorException);
    store.sessions.clear();
    await expect(service.getFeed({ userId: 'u1', deviceId: null, query: { cursor }, now: NOW })).rejects.toBeInstanceOf(
      FeedSessionExpiredException,
    );
  });

  it('serves the global order with a keyset cursor when Redis is down (plan 4.6)', async () => {
    const all = Array.from({ length: 25 }, (_, i) => cand(ENTITY_TYPES.LISTING, i + 1));
    const { service, store, interests } = setup(all);
    store.available = false;
    const first = await service.getFeed({ userId: null, deviceId: null, query: { limit: 10 }, now: NOW });
    expect(first.sessionId).toBeNull();
    expect(first.personalized).toBe(false);
    expect(first.items.every((i) => i.kind === 'card' && i.layout === 'small')).toBe(true);
    expect(cardKeys(first)).toEqual(Array.from({ length: 10 }, (_, i) => `CAR:${i + 1}`));
    expect(interests.profile).not.toHaveBeenCalled();
    const second = await service.getFeed({ userId: null, deviceId: null, query: { cursor: first.nextCursor as string, limit: 10 }, now: NOW });
    expect(cardKeys(second)[0]).toBe('CAR:11');
    const third = await service.getFeed({ userId: null, deviceId: null, query: { cursor: second.nextCursor as string, limit: 10 }, now: NOW });
    expect(cardKeys(third)).toHaveLength(5);
    expect(third.hasMore).toBe(false);
  });

  it('puts the near-you strip on the first page only, and keeps its cards out of the list', async () => {
    const all = [
      ...Array.from({ length: 30 }, (_, i) => cand(ENTITY_TYPES.LISTING, i + 1, { sellerId: `c${i % 8}` })),
      ...Array.from({ length: 4 }, (_, i) => cand(ENTITY_TYPES.CAR_SERVICE, 100 + i, { baseScore: 5 })),
    ];
    const { service } = setup(all);
    let res = await service.getFeed({ userId: 'u1', deviceId: null, query: { limit: 20 }, now: NOW });
    const strip = res.items.find((i): i is FeedStripItem => i.kind === 'strip');
    expect(strip?.strip.type).toBe('nearby_services');
    expect(strip?.strip.title).toBe('خدمات بالقرب منك في مسقط');
    expect(strip?.strip.seeAll).toEqual({ section: 'services', governorateId: 1 });
    const stripIds = new Set(strip!.strip.items.map((i) => `SERVICE:${i.id}`));
    const seen = [...cardKeys(res)];
    while (res.hasMore) {
      res = await service.getFeed({ userId: 'u1', deviceId: null, query: { cursor: res.nextCursor as string, limit: 20 }, now: NOW });
      expect(res.items.some((i) => i.kind === 'strip')).toBe(false);
      seen.push(...cardKeys(res));
    }
    for (const k of seen) expect(stripIds.has(k)).toBe(false);
  });

  it('marks isOwn and isFavorite for the signed-in viewer and sizes images by layout', async () => {
    const all = Array.from({ length: 12 }, (_, i) => cand(ENTITY_TYPES.LISTING, i + 1, { sellerId: i === 0 ? 'u1' : `s${i}` }));
    const { service, repo } = setup(all);
    repo.favorites.mockResolvedValue(new Set([`${ENTITY_TYPES.LISTING}:3`]));
    const res = await service.getFeed({ userId: 'u1', deviceId: null, query: { section: 'cars', limit: 12 }, now: NOW });
    const byId = new Map(res.items.filter((i): i is FeedCardItem => i.kind === 'card').map((i) => [i.id, i]));
    expect(byId.get('1')?.card.isOwn).toBe(true);
    expect(byId.get('3')?.card.isFavorite).toBe(true);
    expect(byId.get('4')?.card.isFavorite).toBe(false);
    for (const item of byId.values()) {
      const url = (item.card.images as Array<{ url: string }>)[0].url;
      expect(url).toContain(item.layout === 'large' ? 'w_800' : 'w_400');
    }
  });

  it('gives a guest no favourites and a device session nobody else can read', async () => {
    const all = Array.from({ length: 20 }, (_, i) => cand(ENTITY_TYPES.LISTING, i + 1));
    const { service, repo } = setup(all);
    const device = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const res = await service.getFeed({ userId: null, deviceId: device, query: { limit: 10 }, now: NOW });
    expect(repo.favorites).not.toHaveBeenCalled();
    await expect(
      service.getFeed({ userId: null, deviceId: null, query: { cursor: res.nextCursor as string }, now: NOW }),
    ).rejects.toBeInstanceOf(InvalidFeedCursorException);
  });
});

describe('indexAfterRows', () => {
  it('counts a large card as one row and two small cards as one row', () => {
    expect(indexAfterRows(['large', 'small', 'small', 'small', 'small'], 2)).toBe(3);
    expect(indexAfterRows(['small', 'small', 'small', 'small', 'large'], 2)).toBe(4);
    expect(indexAfterRows(['small', 'small'], 5)).toBe(2);
  });
});

describe('readDeviceIdHeader (G9)', () => {
  it('accepts a UUID v4, ignores a missing header and rejects anything else', () => {
    expect(readDeviceId(undefined)).toBeNull();
    expect(readDeviceId('0F8FAD5B-D9CB-469F-A165-70867728950E')).toBe('0f8fad5b-d9cb-469f-a165-70867728950e');
    expect(() => readDeviceId('abc')).toThrow(BadRequestException);
    expect(() => readDeviceId('6ba7b810-9dad-11d1-80b4-00c04fd430c8')).toThrow(BadRequestException);
  });
});
