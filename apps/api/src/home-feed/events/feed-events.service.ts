import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { FeedSubjectType } from '@prisma/client';
import { createHash } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { FeedEntityType } from '../home-feed.constants';
import { FeedSubject } from '../api/feed-interests.service';
import { FeedEventDto, FeedEventsResponse } from './feed-events.dto';
import {
  areFeedEventsEnabled,
  ENTITY_TYPE_FROM_CONTRACT,
  EVENT_DEDUPE_TTL_SECONDS,
  EVENT_MAX_AGE_MS,
  EVENT_MAX_FUTURE_MS,
  MIN_DWELL_MS,
  NEW_ACCOUNT_HOURS,
  OPEN_DETAIL_COOLDOWN_SECONDS,
  SIMILAR_SOURCE,
} from './feed-events.constants';
import { omanStatDay } from './feed-stat-day';
import {
  cleanFilters,
  cleanSearchQuery,
  FeedInterestsWriter,
  filterInterests,
  INTEREST_WEIGHTS,
  InterestDelta,
  listingInterests,
  ListingFacts,
  SearchRecord,
} from './feed-interests.writer';
import { FeedStatsBuffer, FULL_UNITS, HALF_UNITS, StatIncrement } from './feed-stats.buffer';
import { SimilarLogWriter, ViewedAd } from './similar-log.writer';

const DEDUPE_PREFIX = 'home:ev:id';
const IMPRESSION_PREFIX = 'home:ev:imp';
const OPEN_PREFIX = 'home:ev:open';
const DWELL_PREFIX = 'home:ev:dwell';

/** An event that passed the checks, with its listing resolved to the outbox name. */
export interface AcceptedFeedEvent {
  event: FeedEventDto;
  at: Date;
  entityType: FeedEntityType | null;
  /** The listing as the home has it, for events on a listing. */
  item: ListingFacts | null;
}

export interface IngestInput {
  userId: string | null;
  deviceId: string | null;
  events: readonly FeedEventDto[];
  now: Date;
}

export function subjectFor(userId: string | null, deviceId: string | null): FeedSubject {
  if (userId) return { type: FeedSubjectType.USER, id: userId };
  if (deviceId) return { type: FeedSubjectType.DEVICE, id: deviceId };
  throw new BadRequestException({
    statusCode: 400,
    code: 'VALIDATION_FAILED',
    message: 'X-Device-Id مطلوب',
  });
}

/** The app's id when it sends one, else a hash of the event itself. */
export function eventDedupeId(e: FeedEventDto): string {
  if (e.id) return e.id;
  return createHash('sha1')
    .update(
      JSON.stringify([
        e.type,
        e.at,
        e.entityType,
        e.entityId,
        e.sessionId,
        e.servingId,
        e.position,
        e.query,
        e.filters,
        e.dwellMs,
      ]),
    )
    .digest('hex');
}

/** Older than 24 hours or more than 5 minutes ahead is dropped. */
export function isInTimeWindow(at: Date, now: Date): boolean {
  const t = at.getTime();
  if (!Number.isFinite(t)) return false;
  return t >= now.getTime() - EVENT_MAX_AGE_MS && t <= now.getTime() + EVENT_MAX_FUTURE_MS;
}

const isFromSimilarRow = ({ event }: AcceptedFeedEvent) => event.source === SIMILAR_SOURCE;

function viewedAd(e: AcceptedFeedEvent): ViewedAd {
  const { entityId, servingId, position } = e.event;
  return {
    entityType: e.entityType as FeedEntityType,
    entityId: entityId as string,
    at: e.at,
    similar: isFromSimilarRow(e) ? { servingId: servingId as string, position: position as number } : null,
  };
}

/** What one batch counted: the first opens and dwells, and the similar cards seen for the first time. */
interface Recorded {
  firsts: Set<AcceptedFeedEvent>;
  similarShown: AcceptedFeedEvent[];
}

/** An account under 24 hours old or without a confirmed phone counts half. */
export function actorUnits(
  user: { createdAt: Date; phoneVerifiedAt: Date | null } | null,
  now: Date,
): number {
  if (!user) return FULL_UNITS;
  const young = now.getTime() - user.createdAt.getTime() < NEW_ACCOUNT_HOURS * 3_600_000;
  return young || !user.phoneVerifiedAt ? HALF_UNITS : FULL_UNITS;
}

/**
 * POST /api/v1/events. Drops events outside the time
 * window, duplicates, events on the sender's own listing and on
 * listings the home doesn't show, then counts impressions and detail
 * opens into listing_daily_stats through the Redis buffer. Interests and
 * searches are written by the personalization step that follows.
 */
@Injectable()
export class FeedEventsService {
  private readonly logger = new Logger(FeedEventsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly stats: FeedStatsBuffer,
    private readonly interests: FeedInterestsWriter,
    private readonly similarLog: SimilarLogWriter,
  ) {}

  async ingest(input: IngestInput): Promise<FeedEventsResponse> {
    const subject = subjectFor(input.userId, input.deviceId);
    const total = input.events.length;
    if (!areFeedEventsEnabled() || !this.redis.isReady()) return { accepted: 0, dropped: total };

    try {
      const accepted = await this.filter(subject, input);
      if (accepted.length > 0) {
        const units = await this.subjectUnits(subject, input.now);
        const { firsts, similarShown } = await this.record(subject, accepted, units);
        await this.learn(subject, input.now, accepted, firsts, units);
        await this.similarLog.recordViews(subject, {
          shown: similarShown.map(viewedAd),
          opened: accepted.filter((e) => e.event.type === 'open_detail').map(viewedAd),
        });
      }
      return { accepted: accepted.length, dropped: total - accepted.length };
    } catch (err) {
      // The app drops a batch on 202, so a server fault here must not turn into
      // a retry storm; the events are lost, the home is not affected.
      this.logger.warn(`home events batch failed: ${(err as Error).message}`);
      return { accepted: 0, dropped: total };
    }
  }

  /** Every check that can drop an event, in order. */
  async filter(subject: FeedSubject, input: IngestInput): Promise<AcceptedFeedEvent[]> {
    const client = this.redis.getClient();
    const prefix = `${subject.type}:${subject.id}`;

    let events: AcceptedFeedEvent[] = [];
    for (const event of input.events) {
      const at = new Date(event.at);
      if (!isInTimeWindow(at, input.now)) continue;
      if (event.type === 'dwell' && (event.dwellMs ?? 0) < MIN_DWELL_MS) continue;
      const entityType = event.entityType
        ? (ENTITY_TYPE_FROM_CONTRACT[event.entityType] ?? null)
        : null;
      events.push({ event, at, entityType, item: null });
    }
    if (events.length === 0) return [];

    // One SET NX per event id; the same id inside one batch counts once too.
    const seenInBatch = new Set<string>();
    const ids = events.map((e) => eventDedupeId(e.event));
    const dedupe = client.pipeline();
    for (const id of ids)
      dedupe.set(`${DEDUPE_PREFIX}:${prefix}:${id}`, '1', 'EX', EVENT_DEDUPE_TTL_SECONDS, 'NX');
    const fresh = (await dedupe.exec()) ?? [];
    events = events.filter((_, i) => {
      const firstSeen = fresh[i]?.[1] === 'OK' && !seenInBatch.has(ids[i]);
      seenInBatch.add(ids[i]);
      return firstSeen;
    });

    // Only listings the home can show, and never the sender's own.
    const onListing = events.filter((e) => e.entityType && e.event.entityId);
    if (onListing.length > 0) {
      const items = await this.prisma.feedItem.findMany({
        where: {
          OR: onListing.map((e) => ({
            entityType: e.entityType as string,
            entityId: e.event.entityId as string,
          })),
        },
        select: {
          entityType: true,
          entityId: true,
          sellerId: true,
          isVisible: true,
          section: true,
          subKey: true,
          modelKey: true,
          price: true,
          governorateId: true,
        },
      });
      const known = new Map(items.map((i) => [`${i.entityType}:${i.entityId}`, i]));
      const kept: AcceptedFeedEvent[] = [];
      for (const e of events) {
        if (!e.entityType) {
          kept.push(e);
          continue;
        }
        const item = known.get(`${e.entityType}:${e.event.entityId}`);
        if (!item || !item.isVisible) continue;
        if (subject.type === FeedSubjectType.USER && item.sellerId === subject.id) continue;
        kept.push({
          ...e,
          item: {
            section: item.section,
            subKey: item.subKey,
            modelKey: item.modelKey,
            price: item.price === null ? null : Number(item.price),
            governorateId: item.governorateId,
          },
        });
      }
      events = kept;
    }
    return events;
  }

  /** A new or unconfirmed account counts half; a guest device counts full. */
  private async subjectUnits(subject: FeedSubject, now: Date): Promise<number> {
    if (subject.type !== FeedSubjectType.USER) return FULL_UNITS;
    const user = await this.prisma.user.findUnique({
      where: { id: subject.id },
      select: { createdAt: true, phoneVerifiedAt: true },
    });
    return actorUnits(user, now);
  }

  /**
   * Counts impressions and opens into the daily stats. Returns the opens and
   * dwells that are the first on their listing this hour, which are the ones
   * that also feed interests. A card seen in a similar row is not a home
   * impression, because popularity is divided by those.
   */
  private async record(
    subject: FeedSubject,
    events: readonly AcceptedFeedEvent[],
    units: number,
  ): Promise<Recorded> {
    const impressions = events.filter((e) => e.event.type === 'impression');
    const opens = events.filter((e) => e.event.type === 'open_detail');
    const dwells = events.filter((e) => e.event.type === 'dwell');
    const recorded: Recorded = { firsts: new Set(), similarShown: [] };
    if (impressions.length === 0 && opens.length === 0 && dwells.length === 0) return recorded;

    const client = this.redis.getClient();
    const prefix = `${subject.type}:${subject.id}`;
    const once = client.pipeline();
    // One impression per listing in a page session, or in one serving of a similar row.
    for (const e of impressions) {
      once.set(
        `${IMPRESSION_PREFIX}:${prefix}:${e.event.sessionId ?? e.event.servingId}:${e.entityType}:${e.event.entityId}`,
        '1',
        'EX',
        EVENT_DEDUPE_TTL_SECONDS,
        'NX',
      );
    }
    // Opening or staying on the same listing again within the hour counts once, like listing views.
    for (const e of opens) {
      once.set(
        `${OPEN_PREFIX}:${prefix}:${e.entityType}:${e.event.entityId}`,
        '1',
        'EX',
        OPEN_DETAIL_COOLDOWN_SECONDS,
        'NX',
      );
    }
    for (const e of dwells) {
      once.set(
        `${DWELL_PREFIX}:${prefix}:${e.entityType}:${e.event.entityId}`,
        '1',
        'EX',
        OPEN_DETAIL_COOLDOWN_SECONDS,
        'NX',
      );
    }
    const results = (await once.exec()) ?? [];

    const increments: StatIncrement[] = [];
    [...impressions, ...opens, ...dwells].forEach((e, i) => {
      if (results[i]?.[1] !== 'OK') return;
      const isImpression = e.event.type === 'impression';
      if (!isImpression) recorded.firsts.add(e);
      if (e.event.type === 'dwell') return;
      if (isImpression && isFromSimilarRow(e)) {
        recorded.similarShown.push(e);
        return;
      }
      increments.push({
        entityType: e.entityType as FeedEntityType,
        entityId: e.event.entityId as string,
        day: omanStatDay(e.at),
        metric: isImpression ? 'impressions' : 'detailOpens',
        units: isImpression ? FULL_UNITS : units,
      });
    });
    await this.stats.add(increments);
    return recorded;
  }

  /**
   * Opens, dwells over 10 seconds, searches and filters build the
   * viewer's interests; searches and filters also go to the search history
   * with phones and emails taken out. Impressions don't. The writer
   * skips a viewer with personalization off.
   */
  private async learn(
    subject: FeedSubject,
    now: Date,
    events: readonly AcceptedFeedEvent[],
    firsts: ReadonlySet<AcceptedFeedEvent>,
    units: number,
  ): Promise<void> {
    const factor = units / FULL_UNITS;
    const deltas: InterestDelta[] = [];
    const searches: SearchRecord[] = [];
    for (const e of events) {
      const { event } = e;
      switch (event.type) {
        case 'open_detail':
        case 'dwell':
          if (e.item && firsts.has(e))
            deltas.push(...listingInterests(e.item, INTEREST_WEIGHTS[event.type] * factor));
          break;
        case 'search': {
          const section = event.section as string;
          deltas.push(...filterInterests(section, null, INTEREST_WEIGHTS.search * factor));
          searches.push({ section, query: cleanSearchQuery(event.query), filters: null, at: e.at });
          break;
        }
        case 'filter_apply': {
          const section = event.section as string;
          const filters = cleanFilters(event.filters);
          deltas.push(...filterInterests(section, filters, INTEREST_WEIGHTS.filter_apply * factor));
          searches.push({ section, query: null, filters, at: e.at });
          break;
        }
        default:
          break;
      }
    }
    await this.interests.apply(subject, deltas, searches, now);
  }
}
