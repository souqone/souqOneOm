import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { FeedSubjectType } from '@prisma/client';
import { ENTITY_TYPES } from '../../common/constants/entity-types.constants';
import { UserBlocksService } from '../../moderation/user-blocks.service';
import { RedisService } from '../../redis/redis.service';
import {
  CARD_LARGE_TRANSFORMATION,
  CARD_SMALL_TRANSFORMATION,
  withCloudinaryTransform,
} from '../cloudinary-transform';
import { FeedEntityType } from '../home-feed.constants';
import {
  InterestProfile,
  isProfileEmpty,
  mergeCandidatePools,
  RankCandidate,
  ScoredCandidate,
  scoreCandidates,
} from '../ranking/feed-personalization';
import { CANDIDATE_POOLS, FEED_WEIGHTS_VERSION, SLOT_RULES, STRIP_RULES } from '../ranking/feed-ranking.config';
import {
  arrangeFeed,
  ArrangeState,
  INITIAL_ARRANGE_STATE,
  pickNearYou,
  pickQuickPicks,
} from '../ranking/feed-slots';
import { decodeFeedCursor, encodeFeedCursor } from '../session/feed-cursor';
import { pageEnd, SessionLayout } from '../session/feed-page';
import {
  FEED_PAGE_LIMIT_DEFAULT,
  FEED_SESSION_BATCH_SIZE,
  FeedTab,
} from '../session/feed-session.constants';
import { FeedSessionExpiredException, InvalidFeedCursorException } from '../session/feed-session.errors';
import {
  FeedSessionEntry,
  FeedSessionMeta,
  FeedSessionStore,
  FeedViewer,
} from '../session/feed-session.store';
import { EntityRef, FeedCandidatesRepository, parseRefKey, refKey } from './feed-candidates.repository';
import { FeedInterestsService, FeedSubject } from './feed-interests.service';
import { FeedLocationService, ResolvedLocation } from './feed-location.service';
import { HomeFeedQueryDto } from './home-feed-query.dto';
import {
  contractKey,
  CONTRACT_ENTITY_TYPE,
  FeedCardItem,
  FeedLocationResponse,
  FeedResponseItem,
  FeedStripItem,
  HOME_FEED_CONTRACT_VERSION,
  HomeFeedResponse,
} from './home-feed.contract';
import { isHomeFeedV2On } from './home-feed.flag';

export interface HomeFeedRequest {
  userId: string | null;
  /** X-Device-Id, already checked to be a UUID v4 by the controller. */
  deviceId: string | null;
  query: HomeFeedQueryDto;
  now?: Date;
}

/** What a session keeps in its state field besides the slot rule state. */
interface SessionState {
  arrange: ArrangeState;
  /** Strip cards on the first page, never placed in the list (no repeats). */
  stripKeys: string[];
}

type StoredLocation = FeedLocationResponse & { point: ResolvedLocation['point'] };

interface Viewer {
  userId: string | null;
  session: FeedViewer;
  subject: FeedSubject | null;
  blocked: Set<string>;
}

interface Batch {
  entries: FeedSessionEntry[];
  state: ArrangeState;
  exhausted: boolean;
}

interface PageCard {
  entry: FeedSessionEntry;
  ref: EntityRef;
  sellerId: string;
  card: Record<string, unknown>;
  /** Raw session position just after this card. */
  after: number;
}

/** Visible cards read ahead of the page, so one removed card doesn't shorten it. */
const LOOKAHEAD = 6;
/** Most rounds of reading and filtering one page may take. */
const MAX_READ_ROUNDS = 4;

/** Index after which a strip goes: after `row` rows, never inside a pair of small cards. */
export function indexAfterRows(layouts: readonly SessionLayout[], row: number): number {
  let rows = 0;
  let pendingSmall = false;
  for (let i = 0; i < layouts.length; i++) {
    if (layouts[i] === 'large' || pendingSmall) {
      rows++;
      pendingSmall = false;
    } else {
      pendingSmall = true;
    }
    if (!pendingSmall && rows >= row) return i + 1;
  }
  return layouts.length;
}

/**
 * The smart home feed (plan 4.4 to 4.6, contract section 4).
 *
 * First page: rank the candidates for this viewer and tab, keep about 300 of
 * them in a Redis session, and serve the page from the session with the
 * strips. Next pages: read on from the session by offset; when it runs out,
 * add the next batch without anything already shown (G20). Every page is
 * checked again against the listing tables (G12) and the viewer's blocks
 * (G11) before it is sent. If Redis is down the page comes from the global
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
    private readonly redis: RedisService,
    @Optional() private readonly userBlocks?: UserBlocksService,
  ) {}

  isEnabledFor(userId: string | null): boolean {
    return isHomeFeedV2On(userId);
  }

  async getFeed(req: HomeFeedRequest): Promise<HomeFeedResponse> {
    if (!this.isEnabledFor(req.userId)) {
      throw new NotFoundException({ statusCode: 404, code: 'HOME_FEED_DISABLED', message: 'الصفحة غير متاحة' });
    }
    const started = Date.now();
    const now = req.now ?? new Date();
    const limit = req.query.limit ?? FEED_PAGE_LIMIT_DEFAULT;
    const viewer = await this.viewerOf(req);

    let response: HomeFeedResponse;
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
        response = await this.globalPage(cursor.section, { score: cursor.score, key: cursor.key }, limit, location, viewer, now);
      } else {
        mode = 'next';
        response = await this.nextPage(cursor.sessionId, cursor.section, cursor.offset, limit, viewer, now);
      }
    } else {
      const section: FeedTab = req.query.section ?? 'all';
      const location = await this.locations.resolve({ ...req.query, userId: viewer.userId });
      const first = await this.firstPage(section, limit, location, viewer, now);
      mode = first.sessionId ? 'first' : 'global';
      response = first;
    }

    // G29: every home request logs the weights version.
    this.logger.log(
      JSON.stringify({
        event: 'home_feed',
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

  private async viewerOf(req: HomeFeedRequest): Promise<Viewer> {
    const blocked = new Set<string>();
    if (req.userId) {
      // G11: no fallback here; showing a blocked seller is worse than a failed page.
      for (const id of (await this.userBlocks?.getBlockedIdsByBlocker(req.userId)) ?? []) blocked.add(id);
      return {
        userId: req.userId,
        session: { kind: 'user', id: req.userId },
        subject: { type: FeedSubjectType.USER, id: req.userId },
        blocked,
      };
    }
    if (req.deviceId) {
      return {
        userId: null,
        session: { kind: 'device', id: req.deviceId },
        subject: { type: FeedSubjectType.DEVICE, id: req.deviceId },
        blocked,
      };
    }
    return { userId: null, session: { kind: 'anonymous' }, subject: null, blocked };
  }

  // ── ranking ──

  private sectionFilter(section: FeedTab): string | null {
    return section === 'all' ? null : section;
  }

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
    viewer: Viewer,
    now: Date,
  ): Promise<ScoredCandidate[]> {
    const merged = mergeCandidatePools(pools).filter((c) => !viewer.blocked.has(c.sellerId));
    const eligible = await this.withFreshEligibility(merged, now);
    return scoreCandidates(eligible, profile, {
      governorateId: location.governorateId,
      wilayaId: location.wilayaId,
    });
  }

  /**
   * One batch of the session. The first batch reads the plan's pools; later
   * batches (G20) read the global order deep enough to get past everything
   * already shown.
   */
  private async buildBatch(
    section: FeedTab,
    location: StoredLocation,
    profile: InterestProfile,
    viewer: Viewer,
    exclude: ReadonlySet<string>,
    state: ArrangeState,
    now: Date,
  ): Promise<Batch & { scored: ScoredCandidate[] }> {
    const filter = this.sectionFilter(section);
    const globalTake = exclude.size === 0 ? CANDIDATE_POOLS.topGlobal : exclude.size + CANDIDATE_POOLS.topGlobal;
    const pools: Array<Promise<RankCandidate[]>> = [
      exclude.size === 0
        ? this.repo.topByScore(filter, null, globalTake)
        : this.repo.globalAfter(filter, null, globalTake),
      this.repo.newest(filter, now, CANDIDATE_POOLS.newest),
    ];
    if (location.governorateId !== null) {
      pools.push(this.repo.topByScore(filter, location.governorateId, CANDIDATE_POOLS.topGovernorate));
    }
    if (section === 'all') {
      for (const s of profile.topSections.slice(0, CANDIDATE_POOLS.favoriteSections)) {
        pools.push(this.repo.topByScore(s, null, CANDIDATE_POOLS.topPerFavoriteSection));
      }
    }
    const loaded = await Promise.all(pools);
    const globalPoolFull = loaded[0].length >= globalTake;
    const scored = await this.scored(loaded, profile, location, viewer, now);
    const { cards, state: next } = arrangeFeed(scored, {
      now,
      limit: FEED_SESSION_BATCH_SIZE,
      exclude,
      state,
    });
    const left = scored.filter((c) => !exclude.has(c.key)).length - cards.length;
    return {
      entries: cards.map((c) => ({ key: c.candidate.key, layout: c.layout })),
      state: next,
      exhausted: !globalPoolFull && left <= 0,
      scored,
    };
  }

  // ── first page ──

  private async firstPage(
    section: FeedTab,
    limit: number,
    location: ResolvedLocation,
    viewer: Viewer,
    now: Date,
  ): Promise<HomeFeedResponse> {
    if (!this.sessions.isAvailable()) return this.globalPage(section, null, limit, location, viewer, now);

    const { profile, enabled } = await this.interests.profile(viewer.subject, now);
    const personalized = enabled && !isProfileEmpty(profile);

    // Strips first, so their cards stay out of the list (no repeats in a session).
    const strips = await this.pickStrips(section, location, profile, viewer, now);
    const stripKeys = new Set([...strips.nearYou, ...strips.quickPicks].map((c) => c.key));

    const batch = await this.buildBatch(section, location, profile, viewer, stripKeys, INITIAL_ARRANGE_STATE, now);
    const state: SessionState = { arrange: batch.state, stripKeys: [...stripKeys] };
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
    const page = await this.sessionPage(meta, 0, limit, viewer, now);
    const items = await this.withStrips(page.items, strips, location, viewer);
    return { ...page, items };
  }

  private async pickStrips(
    section: FeedTab,
    location: ResolvedLocation,
    profile: InterestProfile,
    viewer: Viewer,
    now: Date,
  ): Promise<{ nearYou: ScoredCandidate[]; quickPicks: ScoredCandidate[] }> {
    try {
      const wantsNear = section === 'all' || section === 'services';
      const [near, quick] = await Promise.all([
        wantsNear
          ? this.repo.nearbyServices(location.governorateId, location.point, STRIP_RULES.nearYouSize * 3)
          : Promise.resolve([]),
        this.repo.quickPicks(this.sectionFilter(section), now, STRIP_RULES.quickPicksSize * 3),
      ]);
      const nearScored = await this.scored([near], profile, location, viewer, now);
      const nearYou = pickNearYou(nearScored, {
        latitude: location.point?.latitude ?? null,
        longitude: location.point?.longitude ?? null,
        governorateId: location.governorateId,
      });
      const taken = new Set(nearYou.map((c) => c.key));
      // Quick picks keep their favourites-and-chats order; blocks still apply.
      const quickOrdered = quick
        .filter((c) => !viewer.blocked.has(c.sellerId))
        .map((c) => ({ ...c, finalScore: c.baseScore }));
      return { nearYou, quickPicks: pickQuickPicks(quickOrdered, taken) };
    } catch (err) {
      this.logger.warn(`home strips failed, sending none: ${(err as Error).message}`);
      return { nearYou: [], quickPicks: [] };
    }
  }

  // ── next pages ──

  private async nextPage(
    sessionId: string,
    section: FeedTab,
    offset: number,
    limit: number,
    viewer: Viewer,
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
    viewer: Viewer,
    now: Date,
  ): Promise<FeedSessionMeta<SessionState>> {
    const shown = await this.sessions.readAllKeys(meta.id);
    if (!shown) throw new FeedSessionExpiredException();
    for (const k of meta.state?.stripKeys ?? []) shown.add(k);
    const { profile } = await this.interests.profile(meta.personalized ? viewer.subject : null, now);
    const batch = await this.buildBatch(
      meta.section,
      meta.location as StoredLocation,
      profile,
      viewer,
      shown,
      meta.state?.arrange ?? INITIAL_ARRANGE_STATE,
      now,
    );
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
    viewer: Viewer,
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
      const kept = await this.filterForViewer(entries, viewer);
      for (const e of entries) {
        pos++;
        const k = kept.get(e.key);
        if (k) collected.push({ ...k, after: pos });
      }
    }

    const atSessionEnd = meta.exhausted && pos >= meta.length;
    const take = collected.slice(0, limit);
    const noMoreAfterTake = collected.length <= limit && atSessionEnd;
    const end = pageEnd(
      take.map((c) => c.entry.layout),
      0,
      limit,
      noMoreAfterTake,
    );
    const page = take.slice(0, end);
    const hasMore = !(noMoreAfterTake && end === take.length);
    const nextOffset = page.length > 0 ? page[page.length - 1].after : pos;

    const items = await this.toCardItems(page, viewer);
    return {
      contractVersion: HOME_FEED_CONTRACT_VERSION,
      sessionId: meta.id,
      generatedAt: meta.createdAt || now.toISOString(),
      section: meta.section,
      personalized: meta.personalized,
      location: publicLocation(meta.location as StoredLocation),
      items,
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
    viewer: Viewer,
    now: Date,
  ): Promise<HomeFeedResponse> {
    const rows = await this.repo.globalAfter(this.sectionFilter(section), after, limit + LOOKAHEAD);
    const kept = await this.filterForViewer(
      rows.map((r) => ({ key: r.key, layout: 'small' as const })),
      viewer,
    );
    const collected: Array<PageCard & { score: number }> = [];
    rows.forEach((r, i) => {
      const k = kept.get(r.key);
      if (k) collected.push({ ...k, after: i + 1, score: r.baseScore });
    });
    const noMore = rows.length < limit + LOOKAHEAD && collected.length <= limit;
    const take = collected.slice(0, limit);
    const end = pageEnd(take.map(() => 'small' as const), 0, limit, noMore);
    const page = take.slice(0, end);
    const hasMore = !(noMore && end === take.length);
    const last = page[page.length - 1];
    const lastRow = last ? rows[last.after - 1] : rows[rows.length - 1];
    return {
      contractVersion: HOME_FEED_CONTRACT_VERSION,
      sessionId: null,
      generatedAt: now.toISOString(),
      section,
      personalized: false,
      location: publicLocation(location),
      items: await this.toCardItems(page, viewer),
      nextCursor:
        hasMore && lastRow
          ? encodeFeedCursor({ kind: 'g', section, score: lastRow.baseScore, key: lastRow.key })
          : null,
      hasMore: hasMore && !!lastRow,
    };
  }

  // ── page-time checks and cards ──

  /**
   * G11 and G12: keeps only cards the section lists would show this viewer
   * right now. Returns the kept ones with their stored card, by key.
   */
  private async filterForViewer(
    entries: FeedSessionEntry[],
    viewer: Viewer,
  ): Promise<Map<string, Omit<PageCard, 'after'>>> {
    const refs: Array<{ entry: FeedSessionEntry; ref: EntityRef }> = [];
    for (const entry of entries) {
      const ref = parseRefKey(entry.key);
      if (ref) refs.push({ entry, ref });
    }
    const [cards, visible] = await Promise.all([
      this.repo.cards(refs.map((r) => r.ref)),
      this.repo.visibleNow(refs.map((r) => r.ref)),
    ]);
    const out = new Map<string, Omit<PageCard, 'after'>>();
    for (const { entry, ref } of refs) {
      const key = refKey(ref);
      const stored = cards.get(key);
      if (!stored || !visible.has(key) || viewer.blocked.has(stored.sellerId)) continue;
      out.set(entry.key, { entry, ref, sellerId: stored.sellerId, card: stored.card });
    }
    return out;
  }

  /** Per-viewer fields (contract section 5): isOwn, isFavorite, operators' isOnline. */
  private async viewerFields(
    cards: Array<{ ref: EntityRef; sellerId: string }>,
    viewer: Viewer,
  ): Promise<{ favorites: Set<string>; online: Set<string> }> {
    const operators = cards.filter((c) => c.ref.entityType === ENTITY_TYPES.OPERATOR_LISTING);
    const [favorites, online] = await Promise.all([
      viewer.userId ? this.repo.favorites(viewer.userId, cards.map((c) => c.ref)) : Promise.resolve(new Set<string>()),
      operators.length > 0
        ? this.redis.getOnlineUserIds(operators.map((c) => c.sellerId)).catch(() => new Set<string>())
        : Promise.resolve(new Set<string>()),
    ]);
    return { favorites, online };
  }

  private decorate(
    c: { ref: EntityRef; sellerId: string; card: Record<string, unknown> },
    layout: SessionLayout,
    viewer: Viewer,
    extra: { favorites: Set<string>; online: Set<string> },
  ): Record<string, unknown> {
    const card: Record<string, unknown> = { ...c.card };
    const transformation = layout === 'large' ? CARD_LARGE_TRANSFORMATION : CARD_SMALL_TRANSFORMATION;
    if (Array.isArray(card.images)) {
      card.images = card.images.map((img: unknown) =>
        img && typeof img === 'object'
          ? { ...(img as Record<string, unknown>), url: withCloudinaryTransform((img as Record<string, unknown>).url, transformation) }
          : img,
      );
    }
    if (c.ref.entityType === ENTITY_TYPES.OPERATOR_LISTING) {
      card.profileImageUrl = withCloudinaryTransform(card.profileImageUrl, transformation);
      card.isOnline = extra.online.has(c.sellerId);
    }
    card.isOwn = viewer.userId !== null && viewer.userId === c.sellerId;
    card.isFavorite = extra.favorites.has(refKey(c.ref));
    return card;
  }

  private async toCardItems(page: PageCard[], viewer: Viewer): Promise<FeedResponseItem[]> {
    const extra = await this.viewerFields(page, viewer);
    return page.map(
      (c): FeedCardItem => ({
        key: contractKey(c.ref.entityType, c.ref.entityId),
        kind: 'card',
        layout: c.entry.layout,
        entityType: CONTRACT_ENTITY_TYPE[c.ref.entityType],
        id: c.ref.entityId,
        card: this.decorate(c, c.entry.layout, viewer, extra),
      }),
    );
  }

  /** Puts the strips into the first page (contract: near you after row 2, quick picks after row 5). */
  private async withStrips(
    items: FeedResponseItem[],
    strips: { nearYou: ScoredCandidate[]; quickPicks: ScoredCandidate[] },
    location: ResolvedLocation,
    viewer: Viewer,
  ): Promise<FeedResponseItem[]> {
    const build = async (
      list: ScoredCandidate[],
      type: FeedStripItem['strip']['type'],
      title: string,
      seeAll?: Record<string, unknown>,
    ): Promise<FeedStripItem | null> => {
      if (list.length === 0) return null;
      const kept = await this.filterForViewer(
        list.map((c) => ({ key: c.key, layout: 'small' as const })),
        viewer,
      );
      const cards = list.map((c) => kept.get(c.key)).filter((c): c is Omit<PageCard, 'after'> => !!c);
      if (cards.length === 0) return null;
      const extra = await this.viewerFields(cards, viewer);
      return {
        key: `strip:${type}`,
        kind: 'strip',
        strip: {
          type,
          title,
          items: cards.map((c) => ({
            entityType: CONTRACT_ENTITY_TYPE[c.ref.entityType as FeedEntityType],
            id: c.ref.entityId,
            card: this.decorate(c, 'small', viewer, extra),
          })),
          ...(seeAll ? { seeAll } : {}),
        },
      };
    };

    const place = location.wilayaName ?? location.governorateName;
    const [near, quick] = await Promise.all([
      build(
        strips.nearYou,
        'nearby_services',
        place ? `خدمات بالقرب منك في ${place}` : 'خدمات بالقرب منك',
        location.wilayaId !== null
          ? { section: 'services', wilayaId: location.wilayaId }
          : location.governorateId !== null
            ? { section: 'services', governorateId: location.governorateId }
            : { section: 'services' },
      ),
      build(strips.quickPicks, 'quick_picks', 'مختارات سريعة'),
    ]);

    const layouts = items.map((i) => (i.kind === 'card' ? i.layout : 'large'));
    const plan: Array<{ at: number; item: FeedStripItem }> = [];
    if (near) plan.push({ at: indexAfterRows(layouts, STRIP_RULES.nearYouAfterRow), item: near });
    if (quick) plan.push({ at: indexAfterRows(layouts, STRIP_RULES.quickPicksAfterRow), item: quick });
    const out = [...items];
    // Insert from the back so earlier positions stay right.
    for (const p of plan.sort((a, b) => b.at - a.at)) out.splice(p.at, 0, p.item);
    return out;
  }
}

function publicLocation(location: StoredLocation | null | undefined): FeedLocationResponse {
  return {
    source: location?.source ?? 'none',
    governorateId: location?.governorateId ?? null,
    governorateName: location?.governorateName ?? null,
    wilayaId: location?.wilayaId ?? null,
    wilayaName: location?.wilayaName ?? null,
  };
}
