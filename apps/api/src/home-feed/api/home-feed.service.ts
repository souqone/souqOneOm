import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { FeedSubjectType } from '@prisma/client';
import { UserBlocksService } from '../../moderation/user-blocks.service';
import { FeedSection } from '../home-feed.constants';
import {
  EMPTY_PROFILE,
  InterestProfile,
  isProfileEmpty,
  mergeCandidatePools,
  RankCandidate,
  ScoredCandidate,
  scoreCandidates,
} from '../ranking/feed-personalization';
import { CANDIDATE_POOLS, FEED_WEIGHTS_VERSION, SLOT_RULES } from '../ranking/feed-ranking.config';
import { arrangeFeed, ArrangeState, INITIAL_ARRANGE_STATE } from '../ranking/feed-slots';
import { decodeFeedCursor, encodeFeedCursor } from '../session/feed-cursor';
import { pageEnd } from '../session/feed-page';
import {
  FEED_PAGE_LIMIT_DEFAULT,
  FEED_SESSION_BATCH_SIZE,
  FeedTab,
  isFeedTab,
} from '../session/feed-session.constants';
import { FeedSessionExpiredException, InvalidFeedCursorException } from '../session/feed-session.errors';
import { FeedSessionEntry, FeedSessionMeta, FeedSessionStore } from '../session/feed-session.store';
import { FeedCandidatesRepository } from './feed-candidates.repository';
import { FeedCardsService, VisibleCard } from './feed-cards.service';
import { FeedInterestsService } from './feed-interests.service';
import { FeedLocationService, ResolvedLocation } from './feed-location.service';
import { FeedModulesService, PickedModules } from './feed-modules.service';
import { feedScopeOf } from './feed-scope';
import { HomeViewer, withoutHiddenSellers } from './feed-viewer';
import { HomeFeedQueryDto } from './home-feed-query.dto';
import {
  FeedCardItem,
  FeedLocationResponse,
  HOME_FEED_CONTRACT_VERSION,
  HomeFeedResponse,
} from './home-feed.contract';
import { isHomeFeedV2On } from './home-feed.flag';
import { LegacyHomeFeedResponse, toLegacyResponse } from './legacy-home-feed';

export interface HomeFeedRequest {
  userId: string | null;
  /** X-Device-Id, already checked to be a UUID v4 by the controller. */
  deviceId: string | null;
  query: HomeFeedQueryDto;
  /** The app speaks the old home contract. */
  legacy: boolean;
  now?: Date;
}

/** What a session keeps in its state field besides the slot rule state. */
interface SessionState {
  arrange: ArrangeState;
  /**
   * Module cards of the first page, never placed in the list (no repeats). The name is the old
   * contract's: sessions already in Redis have it.
   */
  stripKeys: string[];
}

type StoredLocation = FeedLocationResponse & { point: ResolvedLocation['point'] };

interface BatchRequest {
  section: FeedTab;
  location: StoredLocation;
  profile: InterestProfile;
  viewer: HomeViewer;
  exclude: ReadonlySet<string>;
  /** Slot rule state the batch before this one ended on; null for the first batch. */
  previous: ArrangeState | null;
  now: Date;
}

interface Batch {
  entries: FeedSessionEntry[];
  state: ArrangeState;
  exhausted: boolean;
}

interface PageCard extends VisibleCard {
  layout: FeedSessionEntry['layout'];
  /** Raw session position just after this card. */
  after: number;
}

/** Visible cards read ahead of the page, so one removed card doesn't shorten it. */
const LOOKAHEAD = 6;
/** Most rounds of reading and filtering one page may take. */
const MAX_READ_ROUNDS = 4;

/**
 * The smart home feed (plan 4.4 to 4.6, contract section 4).
 *
 * First page: pick the modules, rank the candidates for this viewer and tab,
 * keep about 300 of them in a Redis session, and serve the page from the
 * session. Next pages: read on from the session by offset; when it runs out,
 * add the next batch without anything already shown (G20). Every page is
 * checked again against the listing tables (G12) and the sellers hidden
 * from the viewer (G11) before it is sent. If Redis is down the page comes from the global
 * order with a keyset cursor, so the home never fails because of the session
 * or personalization (plan 4.6).
 */
@Injectable()
export class HomeFeedService {
  private readonly logger = new Logger(HomeFeedService.name);

  constructor(
    private readonly sessions: FeedSessionStore,
    private readonly repo: FeedCandidatesRepository,
    private readonly locations: FeedLocationService,
    private readonly interests: FeedInterestsService,
    private readonly modules: FeedModulesService,
    private readonly cards: FeedCardsService,
    @Optional() private readonly userBlocks?: UserBlocksService,
  ) {}

  isEnabledFor(userId: string | null): boolean {
    return isHomeFeedV2On(userId);
  }

  /** The flag is for the apps that can still show their old home. From contract 4 on, this home is the only one. */
  assertOpenFor(userId: string | null, legacy: boolean): void {
    if (legacy && !this.isEnabledFor(userId)) {
      throw new NotFoundException({ statusCode: 404, code: 'HOME_FEED_DISABLED', message: 'الصفحة غير متاحة' });
    }
  }

  async getFeed(req: HomeFeedRequest): Promise<HomeFeedResponse | LegacyHomeFeedResponse> {
    this.assertOpenFor(req.userId, req.legacy);
    const started = Date.now();
    const now = req.now ?? new Date();
    const limit = req.query.limit ?? FEED_PAGE_LIMIT_DEFAULT;
    const viewer = await this.viewerOf(req);

    let page: HomeFeedResponse;
    let mode: 'first' | 'next' | 'global';
    if (req.query.cursor !== undefined) {
      const cursor = decodeFeedCursor(req.query.cursor);
      if (!cursor) throw new InvalidFeedCursorException();
      if (req.query.section !== undefined && req.query.section !== cursor.section) {
        throw new InvalidFeedCursorException();
      }
      if (cursor.kind === 'g') {
        mode = 'global';
        const location = await this.locations.resolve({ ...req.query, userId: viewer.userId });
        page = await this.globalPage(cursor.section, { score: cursor.score, key: cursor.key }, limit, location, viewer, now);
      } else {
        mode = 'next';
        page = await this.nextPage(cursor.sessionId, cursor.section, cursor.offset, limit, viewer, now);
      }
    } else {
      const section: FeedTab = req.query.section ?? 'all';
      const location = await this.locations.resolve({ ...req.query, userId: viewer.userId });
      page = await this.firstPage(section, limit, location, viewer, now);
      mode = page.sessionId ? 'first' : 'global';
    }
    const response = viewer.legacy ? toLegacyResponse(page) : page;

    // G29: every home request logs the weights version.
    this.logger.log(
      JSON.stringify({
        event: 'home_feed',
        contract: response.contractVersion,
        weightsVersion: FEED_WEIGHTS_VERSION,
        mode,
        section: response.section,
        personalized: response.personalized,
        location: response.location.source,
        items: response.items.length,
        hasMore: response.hasMore,
        ms: Date.now() - started,
      }),
    );
    return response;
  }

  // ── viewer ──

  private async viewerOf(req: HomeFeedRequest): Promise<HomeViewer> {
    const { legacy } = req;
    if (req.userId) {
      // G11: no fallback here; showing a blocked seller is worse than a failed page.
      const blocked = (await this.userBlocks?.getBlockedIdsByBlocker(req.userId)) ?? [];
      return {
        userId: req.userId,
        session: { kind: 'user', id: req.userId },
        subject: { type: FeedSubjectType.USER, id: req.userId },
        hiddenSellers: new Set([...blocked, req.userId]),
        legacy,
      };
    }
    if (req.deviceId) {
      return {
        userId: null,
        session: { kind: 'device', id: req.deviceId },
        subject: { type: FeedSubjectType.DEVICE, id: req.deviceId },
        hiddenSellers: new Set(),
        legacy,
      };
    }
    return { userId: null, session: { kind: 'anonymous' }, subject: null, hiddenSellers: new Set(), legacy };
  }

  // ── ranking ──

  /** Marks which new listings may take the fresh slot (G28). */
  private async withFreshEligibility(candidates: RankCandidate[], now: Date): Promise<RankCandidate[]> {
    const cutoff = now.getTime() - SLOT_RULES.freshMaxAgeHours * 3_600_000;
    const young = candidates.filter((c) => c.publishedAt.getTime() >= cutoff);
    if (young.length === 0) return candidates;
    const trusted = await this.repo.trustedNewSellers(young.map((c) => c.sellerId), now);
    return candidates.map((c) =>
      c.publishedAt.getTime() >= cutoff ? { ...c, freshSlotEligible: trusted.has(c.sellerId) } : c,
    );
  }

  private async scored(
    pools: RankCandidate[][],
    profile: InterestProfile,
    location: StoredLocation,
    viewer: HomeViewer,
    now: Date,
  ): Promise<ScoredCandidate[]> {
    const merged = withoutHiddenSellers(mergeCandidatePools(pools), viewer);
    const eligible = await this.withFreshEligibility(merged, now);
    return scoreCandidates(eligible, profile, location);
  }

  /**
   * One batch of the session. The first batch reads the plan's pools, which viewers share in the
   * cache; later batches (G20) read the global order deep enough to get past everything already
   * shown.
   */
  private async buildBatch(request: BatchRequest): Promise<Batch> {
    const { section, location, profile, viewer, exclude, previous, now } = request;
    const scope = feedScopeOf(section, viewer.legacy);
    const globalTake = previous ? exclude.size + CANDIDATE_POOLS.topGlobal : CANDIDATE_POOLS.topGlobal;
    const pools: Array<Promise<RankCandidate[]>> = [
      previous
        ? this.repo.globalAfter(scope, null, globalTake, viewer.hiddenSellers)
        : this.repo.topByScore(scope, null, globalTake),
      this.repo.newest(scope, now, CANDIDATE_POOLS.newest),
    ];
    if (location.governorateId !== null) {
      pools.push(this.repo.topByScore(scope, location.governorateId, CANDIDATE_POOLS.topGovernorate));
    }
    if (section === 'all') {
      for (const favorite of this.favoriteSections(profile, viewer)) {
        pools.push(this.repo.topByScore(favorite, null, CANDIDATE_POOLS.topPerFavoriteSection));
      }
    }
    const loaded = await Promise.all(pools);
    const globalPoolFull = loaded[0].length >= globalTake;
    const scored = await this.scored(loaded, profile, location, viewer, now);
    const { cards, state: next } = arrangeFeed(scored, {
      now,
      limit: FEED_SESSION_BATCH_SIZE,
      mixSections: section === 'all' || viewer.legacy,
      exclude,
      state: previous ?? INITIAL_ARRANGE_STATE,
    });
    const left = scored.filter((c) => !exclude.has(c.key)).length - cards.length;
    return {
      entries: cards.map((c) => ({ key: c.candidate.key, layout: c.layout })),
      state: next,
      exhausted: !globalPoolFull && left <= 0,
    };
  }

  /** Sections this viewer looks at most, out of the ones the "all" tab holds. */
  private favoriteSections(profile: InterestProfile, viewer: HomeViewer): FeedSection[] {
    return profile.topSections
      .filter((s): s is FeedSection => isFeedTab(s) && s !== 'all' && (viewer.legacy || s !== 'operators'))
      .slice(0, CANDIDATE_POOLS.favoriteSections);
  }

  // ── first page ──

  private async firstPage(
    section: FeedTab,
    limit: number,
    location: ResolvedLocation,
    viewer: HomeViewer,
    now: Date,
  ): Promise<HomeFeedResponse> {
    if (!this.sessions.isAvailable()) return this.globalPage(section, null, limit, location, viewer, now);

    const { profile, enabled } = await this.interests.profile(viewer.subject, now);
    const personalized = enabled && !isProfileEmpty(profile);

    // Modules first, so their cards stay out of the list (no repeats in a session).
    const picked = await this.modules.pick({ tab: section, location, profile, viewer, now });
    const moduleKeys = listKeysOf(picked);

    const batch = await this.buildBatch({
      section,
      location,
      profile,
      viewer,
      exclude: moduleKeys,
      previous: null,
      now,
    });
    const state: SessionState = { arrange: batch.state, stripKeys: [...moduleKeys] };
    const sessionId = await this.sessions.create<SessionState>({
      viewer: viewer.session,
      section,
      location,
      state,
      entries: batch.entries,
      exhausted: batch.exhausted,
      personalized,
      weightsVersion: FEED_WEIGHTS_VERSION,
    });
    if (!sessionId) return this.globalPage(section, null, limit, location, viewer, now);

    const meta: FeedSessionMeta<SessionState> = {
      id: sessionId,
      section,
      location,
      state,
      exhausted: batch.exhausted,
      personalized,
      weightsVersion: FEED_WEIGHTS_VERSION,
      createdAt: now.toISOString(),
      length: batch.entries.length,
    };
    const [page, modules] = await Promise.all([
      this.sessionPage(meta, 0, limit, viewer, now),
      picked && this.modules.render(picked, viewer),
    ]);
    return { ...page, modules };
  }

  // ── next pages ──

  private async nextPage(
    sessionId: string,
    section: FeedTab,
    offset: number,
    limit: number,
    viewer: HomeViewer,
    now: Date,
  ): Promise<HomeFeedResponse> {
    const lookup = await this.sessions.open<SessionState>(sessionId, viewer.session);
    if (lookup.status === 'wrong_viewer') throw new InvalidFeedCursorException();
    // Redis down mid-scroll: the position is lost, so the app starts again (it then gets the global order).
    if (lookup.status !== 'ok') throw new FeedSessionExpiredException();
    if (lookup.session.section !== section) throw new InvalidFeedCursorException();
    if (offset > lookup.session.length) throw new InvalidFeedCursorException();
    return this.sessionPage(lookup.session, offset, limit, viewer, now);
  }

  /** Adds the next batch (G20). Returns the session as it now stands. */
  private async grow(
    meta: FeedSessionMeta<SessionState>,
    viewer: HomeViewer,
    now: Date,
  ): Promise<FeedSessionMeta<SessionState>> {
    const shown = await this.sessions.readAllKeys(meta.id);
    if (!shown) throw new FeedSessionExpiredException();
    for (const k of meta.state?.stripKeys ?? []) shown.add(k);
    const { profile } = await this.interests.profile(meta.personalized ? viewer.subject : null, now);
    const batch = await this.buildBatch({
      section: meta.section,
      location: meta.location as StoredLocation,
      profile,
      viewer,
      exclude: shown,
      previous: meta.state?.arrange ?? INITIAL_ARRANGE_STATE,
      now,
    });
    const state: SessionState = { arrange: batch.state, stripKeys: meta.state?.stripKeys ?? [] };
    const result = await this.sessions.appendBatch(meta.id, meta.length, batch.entries, state, batch.exhausted || batch.entries.length === 0);
    if (result === 'expired' || result === 'unavailable') throw new FeedSessionExpiredException();
    // 'conflict': another page added the batch first; read the session as it is now.
    const lookup = await this.sessions.open<SessionState>(meta.id, viewer.session);
    if (lookup.status !== 'ok') throw new FeedSessionExpiredException();
    return lookup.session;
  }

  private async sessionPage(
    initial: FeedSessionMeta<SessionState>,
    offset: number,
    limit: number,
    viewer: HomeViewer,
    now: Date,
  ): Promise<HomeFeedResponse> {
    let meta = initial;
    const collected: PageCard[] = [];
    let pos = offset;
    let grewOnce = false;

    for (let round = 0; round < MAX_READ_ROUNDS && collected.length <= limit; round++) {
      const want = limit + 1 - collected.length + LOOKAHEAD;
      const entries = await this.sessions.readEntries(meta.id, pos, want);
      if (entries === null) throw new FeedSessionExpiredException();
      if (entries.length === 0) {
        if (meta.exhausted || grewOnce) break;
        meta = await this.grow(meta, viewer, now);
        grewOnce = true;
        continue;
      }
      const visible = await this.cards.visible(entries.map((e) => e.key), viewer);
      for (const { key, layout } of entries) {
        pos++;
        const card = visible.get(key);
        if (card) collected.push({ ...card, layout, after: pos });
      }
    }

    const atSessionEnd = meta.exhausted && pos >= meta.length;
    const take = collected.slice(0, limit);
    const noMoreAfterTake = collected.length <= limit && atSessionEnd;
    const end = pageEnd(
      take.map((c) => c.layout),
      0,
      limit,
      noMoreAfterTake,
    );
    const page = take.slice(0, end);
    const hasMore = !(noMoreAfterTake && end === take.length);
    const nextOffset = page.length > 0 ? page[page.length - 1].after : pos;

    return {
      contractVersion: HOME_FEED_CONTRACT_VERSION,
      sessionId: meta.id,
      generatedAt: meta.createdAt || now.toISOString(),
      section: meta.section,
      personalized: meta.personalized,
      location: publicLocation(meta.location as StoredLocation),
      modules: null,
      items: await this.toCardItems(page, viewer),
      nextCursor: hasMore
        ? encodeFeedCursor({ kind: 's', sessionId: meta.id, section: meta.section, offset: nextOffset })
        : null,
      hasMore,
    };
  }

  // ── Redis down ──

  private async globalPage(
    section: FeedTab,
    after: { score: number; key: string } | null,
    limit: number,
    location: ResolvedLocation,
    viewer: HomeViewer,
    now: Date,
  ): Promise<HomeFeedResponse> {
    // Without a session nothing remembers the modules' cards, so only this page can leave them out.
    const picked =
      after === null && !viewer.legacy
        ? await this.modules.pick({ tab: section, location, profile: EMPTY_PROFILE, viewer, now })
        : null;
    const moduleKeys = listKeysOf(picked);
    const want = limit + LOOKAHEAD + moduleKeys.size;
    const rows = await this.repo.globalAfter(feedScopeOf(section, viewer.legacy), after, want, viewer.hiddenSellers);
    const collected = await this.smallCards(rows, moduleKeys, viewer);
    const noMore = rows.length < want && collected.length <= limit;
    const take = collected.slice(0, limit);
    const end = pageEnd(take.map((c) => c.layout), 0, limit, noMore);
    const page = take.slice(0, end);
    const hasMore = !(noMore && end === take.length);
    const last = page[page.length - 1];
    const lastRow = last ? rows[last.after - 1] : rows[rows.length - 1];
    const [items, modules] = await Promise.all([
      this.toCardItems(page, viewer),
      picked && this.modules.render(picked, viewer),
    ]);
    return {
      contractVersion: HOME_FEED_CONTRACT_VERSION,
      sessionId: null,
      generatedAt: now.toISOString(),
      section,
      personalized: false,
      location: publicLocation(location),
      modules,
      items,
      nextCursor:
        hasMore && lastRow
          ? encodeFeedCursor({ kind: 'g', section, score: lastRow.baseScore, key: lastRow.key })
          : null,
      hasMore: hasMore && !!lastRow,
    };
  }

  /** The rows this viewer may see, as small cards; `after` counts rows, seen or not. */
  private async smallCards(
    rows: readonly RankCandidate[],
    exclude: ReadonlySet<string>,
    viewer: HomeViewer,
  ): Promise<PageCard[]> {
    const listed = rows.map((r) => r.key).filter((key) => !exclude.has(key));
    const visible = await this.cards.visible(listed, viewer);
    return rows.flatMap((r, i) => {
      const card = visible.get(r.key);
      return card ? [{ ...card, layout: 'small' as const, after: i + 1 }] : [];
    });
  }

  private async toCardItems(page: PageCard[], viewer: HomeViewer): Promise<FeedCardItem[]> {
    const cards = await this.cards.render(page, viewer);
    return cards.map(({ key, ...rest }, i) => ({ key, kind: 'card', layout: page[i].layout, ...rest }));
  }
}

/** Keys of the module cards that the list could hold too. */
function listKeysOf(picked: PickedModules | null): Set<string> {
  return new Set([...(picked?.nearbyServices ?? []), ...(picked?.quickPicks ?? [])].map((c) => c.key));
}

function publicLocation(location: StoredLocation | null | undefined): FeedLocationResponse {
  return {
    source: location?.source ?? 'none',
    governorateId: location?.governorateId ?? null,
    governorateName: location?.governorateName ?? null,
    wilayaId: location?.wilayaId ?? null,
    wilayaName: location?.wilayaName ?? null,
    ...(location?.outsideServiceArea ? { outsideServiceArea: true } : {}),
  };
}
