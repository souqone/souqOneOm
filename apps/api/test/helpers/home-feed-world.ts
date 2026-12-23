import { ENTITY_TYPES } from '../../src/common/constants/entity-types.constants';
import { FeedCandidatesRepository, refKey } from '../../src/home-feed/api/feed-candidates.repository';
import { FeedCardsService } from '../../src/home-feed/api/feed-cards.service';
import { FeedInterestsService } from '../../src/home-feed/api/feed-interests.service';
import { FeedLocationService, ResolvedLocation } from '../../src/home-feed/api/feed-location.service';
import { FeedModulesService } from '../../src/home-feed/api/feed-modules.service';
import { FeedScope } from '../../src/home-feed/api/feed-scope';
import { FeedCard, HomeFeedModules, HomeFeedResponse } from '../../src/home-feed/api/home-feed.contract';
import { HomeFeedRequest, HomeFeedService } from '../../src/home-feed/api/home-feed.service';
import { LegacyHomeFeedResponse } from '../../src/home-feed/api/legacy-home-feed';
import { EMPTY_PROFILE, InterestProfile, RankCandidate } from '../../src/home-feed/ranking/feed-personalization';
import {
  AppendResult,
  FeedSessionEntry,
  FeedSessionLookup,
  FeedSessionMeta,
  FeedSessionStore,
  FeedViewer,
  NewFeedSession,
  viewerTag,
} from '../../src/home-feed/session/feed-session.store';
import { UserBlocksService } from '../../src/moderation/user-blocks.service';
import { OPERATOR_NOT_LIVE, OperatorLive, OperatorLiveService } from '../../src/operators/operator-live.service';
import { FeedAd, feedAd, HOME_NOW } from './home-feed-ads';
import { createTypedMock } from './mock-factory';

const HOUR_MS = 3_600_000;
const copyOf = <T>(value: T): T => JSON.parse(JSON.stringify(value));

export const IN_MUSCAT: ResolvedLocation = {
  source: 'profile',
  governorateId: 1,
  governorateName: 'مسقط',
  wilayaId: null,
  wilayaName: null,
  point: null,
};

/** In-memory stand-in for the Redis session store, same contract. */
export class FakeSessionStore {
  available = true;
  private seq = 0;
  readonly sessions = new Map<
    string,
    { viewer: string; meta: Omit<FeedSessionMeta<unknown>, 'length'>; entries: FeedSessionEntry[] }
  >();

  isAvailable() {
    return this.available;
  }

  async create<S>(input: NewFeedSession<S>): Promise<string | null> {
    if (!this.available) return null;
    const { viewer, entries, ...meta } = input;
    const id = `session_${String(++this.seq).padStart(12, '0')}`;
    this.sessions.set(id, {
      viewer: viewerTag(viewer),
      entries: [...entries],
      meta: { ...copyOf(meta), id, createdAt: HOME_NOW.toISOString() },
    });
    return id;
  }

  async open<S>(id: string, viewer: FeedViewer): Promise<FeedSessionLookup<S>> {
    if (!this.available) return { status: 'unavailable' };
    const session = this.sessions.get(id);
    if (!session) return { status: 'expired' };
    if (session.viewer !== viewerTag(viewer)) return { status: 'wrong_viewer' };
    return { status: 'ok', session: { ...(session.meta as FeedSessionMeta<S>), length: session.entries.length } };
  }

  async readEntries(id: string, offset: number, count: number) {
    return this.sessions.get(id)?.entries.slice(offset, offset + count) ?? null;
  }

  async readAllKeys(id: string) {
    const session = this.sessions.get(id);
    return session ? new Set(session.entries.map((e) => e.key)) : null;
  }

  async appendBatch<S>(
    id: string,
    expected: number,
    entries: FeedSessionEntry[],
    state: S,
    exhausted: boolean,
  ): Promise<AppendResult> {
    const session = this.sessions.get(id);
    if (!session) return 'expired';
    if (session.entries.length !== expected) return 'conflict';
    session.entries.push(...entries);
    session.meta.state = copyOf(state);
    session.meta.exhausted = exhausted;
    return 'appended';
  }
}

function covers(scope: FeedScope, section: string): boolean {
  if (scope === 'adsAndOperators') return true;
  return scope === 'ads' ? section !== 'operators' : section === scope;
}

/** feed_items in memory, behind the reads the home makes. */
function fakeRepository(ads: readonly FeedAd[], engaged: readonly string[], favorites: readonly string[]) {
  const hidden = new Set<string>();
  const inScope = (scope: FeedScope): RankCandidate[] =>
    ads
      .map((ad) => ad.candidate)
      .filter((c) => covers(scope, c.section))
      .sort((a, b) => b.baseScore - a.baseScore || a.key.localeCompare(b.key));
  const byKey = new Map(ads.map((ad) => [ad.candidate.key, ad]));
  return {
    hidden,
    topByScore: jest.fn<ReturnType<FeedCandidatesRepository['topByScore']>, Parameters<FeedCandidatesRepository['topByScore']>>(
      async (scope, governorateId, take) =>
        inScope(scope).filter((c) => governorateId === null || c.governorateId === governorateId).slice(0, take),
    ),
    newest: async (scope: FeedScope, now: Date) =>
      inScope(scope).filter((c) => now.getTime() - c.publishedAt.getTime() < 24 * HOUR_MS),
    servicesAround: async () => inScope('services').filter((c) => c.latitude !== null),
    quickPicks: async (scope: FeedScope) => inScope(scope).filter((c) => engaged.includes(c.entityId)),
    globalAfter: jest.fn<ReturnType<FeedCandidatesRepository['globalAfter']>, Parameters<FeedCandidatesRepository['globalAfter']>>(
      async (scope, after, take, hiddenSellers) => {
        const all = inScope(scope).filter((c) => !hiddenSellers.has(c.sellerId));
        const start = after ? all.findIndex((c) => c.key === after.key) + 1 : 0;
        return all.slice(start, start + take);
      },
    ),
    trustedNewSellers: async (sellerIds: string[]) => new Set(sellerIds),
    cards: async (refs: Parameters<FeedCandidatesRepository['cards']>[0]) => {
      const cards = new Map<string, { sellerId: string; card: Record<string, unknown> }>();
      for (const key of refs.map(refKey)) {
        const ad = byKey.get(key);
        if (ad) cards.set(key, { sellerId: ad.candidate.sellerId, card: ad.card });
      }
      return cards;
    },
    visibleNow: async (refs: Parameters<FeedCandidatesRepository['visibleNow']>[0]) =>
      new Set(refs.map(refKey).filter((key) => !hidden.has(key))),
    favorites: jest.fn(async (_userId: string, refs: Parameters<FeedCandidatesRepository['favorites']>[1]) =>
      new Set(refs.filter((ref) => favorites.includes(ref.entityId)).map(refKey)),
    ),
  };
}

export interface HomeWorldOptions {
  /** Sellers the viewer has blocked. */
  blocked?: string[];
  /** Ids of the ads with favourites or chats this week, for the quick picks. */
  engaged?: string[];
  /** Ids of the viewer's favourites. */
  favorites?: string[];
  location?: ResolvedLocation;
  profile?: InterestProfile;
  /** Presence and rating by operator owner. */
  live?: Record<string, OperatorLive>;
}

/** The real home services on top of an in-memory table, session store and presence. */
export function homeWorld(ads: readonly FeedAd[], options: HomeWorldOptions = {}) {
  const store = new FakeSessionStore();
  const table = fakeRepository(ads, options.engaged ?? [], options.favorites ?? []);
  const interests = { profile: jest.fn(async () => ({ profile: options.profile ?? EMPTY_PROFILE, enabled: true })) };
  const repo = createTypedMock<FeedCandidatesRepository>(table);
  const operatorLive = createTypedMock<OperatorLiveService>({
    read: async (ids) => new Map(ids.map((id) => [id, options.live?.[id] ?? OPERATOR_NOT_LIVE])),
  });
  const cards = new FeedCardsService(repo, operatorLive);
  const modules = new FeedModulesService(repo, cards, operatorLive);
  const service = new HomeFeedService(
    createTypedMock<FeedSessionStore>(store),
    repo,
    createTypedMock<FeedLocationService>({ resolve: async () => options.location ?? IN_MUSCAT }),
    createTypedMock<FeedInterestsService>(interests),
    modules,
    cards,
    createTypedMock<UserBlocksService>({ getBlockedIdsByBlocker: async () => options.blocked ?? [] }),
  );
  const request = (over: Partial<HomeFeedRequest>, legacy: boolean): HomeFeedRequest => ({
    userId: 'viewer-1',
    deviceId: null,
    query: {},
    now: HOME_NOW,
    ...over,
    legacy,
  });
  return {
    service,
    modules,
    store,
    table,
    interests,
    /** One page as an app on the current contract gets it. */
    home: async (over: Partial<HomeFeedRequest> = {}): Promise<HomeFeedResponse> => {
      const response = await service.getFeed(request(over, false));
      if (!('modules' in response)) throw new Error('expected the current contract');
      return response;
    },
    /** One page as an app before contract 4 gets it. */
    legacyHome: async (over: Partial<HomeFeedRequest> = {}): Promise<LegacyHomeFeedResponse> => {
      const response = await service.getFeed(request(over, true));
      if ('modules' in response) throw new Error('expected the old contract');
      return response;
    },
  };
}

export const idsOf = (cards: readonly Pick<FeedCard, 'id'>[] | undefined): string[] => (cards ?? []).map((c) => c.id);

export function moduleIds(modules: HomeFeedModules | null): Record<'nearbyServices' | 'quickPicks' | 'operators', string[]> {
  return {
    nearbyServices: idsOf(modules?.nearbyServices),
    quickPicks: idsOf(modules?.quickPicks),
    operators: idsOf(modules?.operators),
  };
}

export const several = <T>(count: number, make: (n: number) => T): T[] => Array.from({ length: count }, (_, i) => make(i + 1));

/** A home with every section, big enough for more than one page. */
export function homeAds(): FeedAd[] {
  return [
    ...several(9, (n) => feedAd(ENTITY_TYPES.LISTING, n, { baseScore: 0.9 - n / 100 })),
    ...several(7, (n) => feedAd(ENTITY_TYPES.BUS_LISTING, n, { baseScore: 0.88 - n / 100 })),
    ...several(9, (n) => feedAd(ENTITY_TYPES.EQUIPMENT_LISTING, n, { baseScore: 0.86 - n / 100 })),
    // One photo each: these can only be small cards.
    ...several(7, (n) => feedAd(ENTITY_TYPES.SPARE_PART, n, { baseScore: 0.84 - n / 100, imageCount: 1 })),
    ...several(5, (n) => feedAd(ENTITY_TYPES.CAR_SERVICE, n, { baseScore: 0.5 - n / 100 })),
    ...several(3, (n) => feedAd(ENTITY_TYPES.OPERATOR_LISTING, n, { baseScore: 0.885 - n / 100, imageCount: 1 })),
    // Published two hours ago, for the slot kept for new ads.
    feedAd(ENTITY_TYPES.LISTING, 90, { baseScore: 0.2, publishedAt: new Date(HOME_NOW.getTime() - 2 * HOUR_MS) }),
  ];
}

/** What the fixtures are read with: one connected, rated operator, one favourite, two busy ads. */
export const HOME_FIXTURE_OPTIONS: HomeWorldOptions = {
  engaged: ['cars-3', 'parts-2'],
  favorites: ['cars-2'],
  live: { 'seller-of-operators-1': { isOnline: true, averageRating: 4.8, reviewCount: 12 } },
};
