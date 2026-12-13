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
} from './feed-events.constants';
import { omanStatDay } from './feed-stat-day';
import { FeedStatsBuffer, FULL_UNITS, HALF_UNITS, StatIncrement } from './feed-stats.buffer';

const DEDUPE_PREFIX = 'home:ev:id';
const IMPRESSION_PREFIX = 'home:ev:imp';
const OPEN_PREFIX = 'home:ev:open';

/** An event that passed the checks, with its listing resolved to the outbox name. */
export interface AcceptedFeedEvent {
  event: FeedEventDto;
  at: Date;
  entityType: FeedEntityType | null;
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

/** G21: the app's id when it sends one, else a hash of the event itself. */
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
        e.position,
        e.query,
        e.filters,
        e.dwellMs,
      ]),
    )
    .digest('hex');
}

/** Contract section 7: older than 24 hours or more than 5 minutes ahead is dropped. */
export function isInTimeWindow(at: Date, now: Date): boolean {
  const t = at.getTime();
  if (!Number.isFinite(t)) return false;
  return t >= now.getTime() - EVENT_MAX_AGE_MS && t <= now.getTime() + EVENT_MAX_FUTURE_MS;
}

/** G2: an account under 24 hours old or without a confirmed phone counts half. */
export function actorUnits(
  user: { createdAt: Date; phoneVerifiedAt: Date | null } | null,
  now: Date,
): number {
  if (!user) return FULL_UNITS;
  const young = now.getTime() - user.createdAt.getTime() < NEW_ACCOUNT_HOURS * 3_600_000;
  return young || !user.phoneVerifiedAt ? HALF_UNITS : FULL_UNITS;
}

/**
 * POST /api/v1/events (contract section 7). Drops events outside the time
 * window, duplicates (G21), events on the sender's own listing and on
 * listings the home doesn't show (G2), then counts impressions and detail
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
  ) {}

  async ingest(input: IngestInput): Promise<FeedEventsResponse> {
    const subject = subjectFor(input.userId, input.deviceId);
    const total = input.events.length;
    if (!areFeedEventsEnabled() || !this.redis.isReady()) return { accepted: 0, dropped: total };

    try {
      const accepted = await this.filter(subject, input);
      await this.record(subject, input, accepted);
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
      events.push({ event, at, entityType });
    }
    if (events.length === 0) return [];

    // G21: one SET NX per event id; the same id inside one batch counts once too.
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

    // G2: only listings the home can show, and never the sender's own.
    const onListing = events.filter((e) => e.entityType && e.event.entityId);
    if (onListing.length > 0) {
      const items = await this.prisma.feedItem.findMany({
        where: {
          OR: onListing.map((e) => ({
            entityType: e.entityType as string,
            entityId: e.event.entityId as string,
          })),
        },
        select: { entityType: true, entityId: true, sellerId: true, isVisible: true },
      });
      const known = new Map(items.map((i) => [`${i.entityType}:${i.entityId}`, i]));
      events = events.filter((e) => {
        if (!e.entityType) return true;
        const item = known.get(`${e.entityType}:${e.event.entityId}`);
        if (!item || !item.isVisible) return false;
        return !(subject.type === FeedSubjectType.USER && item.sellerId === subject.id);
      });
    }
    return events;
  }

  private async record(
    subject: FeedSubject,
    input: IngestInput,
    events: readonly AcceptedFeedEvent[],
  ): Promise<void> {
    const impressions = events.filter((e) => e.event.type === 'impression');
    const opens = events.filter((e) => e.event.type === 'open_detail');
    if (impressions.length === 0 && opens.length === 0) return;

    const client = this.redis.getClient();
    const prefix = `${subject.type}:${subject.id}`;
    // Contract section 7: one impression per listing in a page session.
    // Opening the same listing again within the hour counts once, like listing views.
    const once = client.pipeline();
    for (const e of impressions) {
      once.set(
        `${IMPRESSION_PREFIX}:${prefix}:${e.event.sessionId}:${e.entityType}:${e.event.entityId}`,
        '1',
        'EX',
        EVENT_DEDUPE_TTL_SECONDS,
        'NX',
      );
    }
    for (const e of opens) {
      once.set(
        `${OPEN_PREFIX}:${prefix}:${e.entityType}:${e.event.entityId}`,
        '1',
        'EX',
        OPEN_DETAIL_COOLDOWN_SECONDS,
        'NX',
      );
    }
    const firsts = (await once.exec()) ?? [];

    let openUnits = FULL_UNITS;
    if (opens.length > 0 && subject.type === FeedSubjectType.USER) {
      const user = await this.prisma.user.findUnique({
        where: { id: subject.id },
        select: { createdAt: true, phoneVerifiedAt: true },
      });
      openUnits = actorUnits(user, input.now);
    }

    const increments: StatIncrement[] = [];
    [...impressions, ...opens].forEach((e, i) => {
      if (firsts[i]?.[1] !== 'OK') return;
      const isImpression = e.event.type === 'impression';
      increments.push({
        entityType: e.entityType as FeedEntityType,
        entityId: e.event.entityId as string,
        day: omanStatDay(e.at),
        metric: isImpression ? 'impressions' : 'detailOpens',
        units: isImpression ? FULL_UNITS : openUnits,
      });
    });
    await this.stats.add(increments);
  }
}
