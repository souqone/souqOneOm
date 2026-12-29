import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  HOME_FEED_ENGAGEMENT_EVENT,
  HomeFeedEngagementPayload,
} from '../../common/events/home-feed-engagement.event';
import { PrismaService } from '../../prisma/prisma.service';
import { FeedSubjectType } from '@prisma/client';
import { RedisService } from '../../redis/redis.service';
import { isFeedEntityType } from '../home-feed.constants';
import { areFeedEventsEnabled, ENGAGEMENT_ONCE_TTL_SECONDS } from './feed-events.constants';
import { actorUnits } from './feed-events.service';
import { FeedInterestsWriter, INTEREST_WEIGHTS, listingInterests } from './feed-interests.writer';
import { omanStatDay } from './feed-stat-day';
import { FeedStatsBuffer, FULL_UNITS } from './feed-stats.buffer';
import { SimilarLogWriter } from './similar-log.writer';

const ONCE_PREFIX = 'home:eng';

/**
 * Favourites and chats are counted by the server where they
 * happen. The seller's own listing never counts, each account counts once
 * per listing (a favourite removed and added again is still one), and a new
 * or unconfirmed account counts half. Never fails the favourite or the chat.
 */
@Injectable()
export class FeedEngagementListener {
  private readonly logger = new Logger(FeedEngagementListener.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly stats: FeedStatsBuffer,
    private readonly interests: FeedInterestsWriter,
    private readonly similarLog: SimilarLogWriter,
  ) {}

  @OnEvent(HOME_FEED_ENGAGEMENT_EVENT, { async: true })
  async handle(payload: HomeFeedEngagementPayload): Promise<boolean> {
    try {
      if (!areFeedEventsEnabled() || !this.redis.isReady()) return false;
      if (!isFeedEntityType(payload.entityType)) return false;
      const item = await this.prisma.feedItem.findUnique({
        where: {
          entityType_entityId: { entityType: payload.entityType, entityId: payload.entityId },
        },
        select: {
          sellerId: true,
          section: true,
          subKey: true,
          modelKey: true,
          price: true,
          governorateId: true,
        },
      });
      if (!item || item.sellerId === payload.actorUserId) return false;

      const onceKey = `${ONCE_PREFIX}:${payload.kind}:${payload.actorUserId}:${payload.entityType}:${payload.entityId}`;
      const first = await this.redis.trySetNX(onceKey, '1', ENGAGEMENT_ONCE_TTL_SECONDS);
      if (first !== 'acquired') return false;
      await this.similarLog.recordContact(payload.actorUserId, payload.entityType, payload.entityId, payload.at);

      const user = await this.prisma.user.findUnique({
        where: { id: payload.actorUserId },
        select: { createdAt: true, phoneVerifiedAt: true },
      });
      const units = actorUnits(user, payload.at);
      const counted = await this.stats.add([
        {
          entityType: payload.entityType,
          entityId: payload.entityId,
          day: omanStatDay(payload.at),
          metric: payload.kind === 'favorite' ? 'favorites' : 'chats',
          units,
        },
      ]);
      // A favourite adds 5 and a chat 8 to the account's interests,
      // half for a new or unconfirmed account.
      const weight = INTEREST_WEIGHTS[payload.kind] * (units / FULL_UNITS);
      await this.interests.apply(
        { type: FeedSubjectType.USER, id: payload.actorUserId },
        listingInterests(
          {
            section: item.section,
            subKey: item.subKey,
            modelKey: item.modelKey,
            price: item.price === null ? null : Number(item.price),
            governorateId: item.governorateId,
          },
          weight,
        ),
        [],
        payload.at,
      );
      return counted;
    } catch (err) {
      this.logger.warn(`home engagement count failed: ${(err as Error).message}`);
      return false;
    }
  }
}
