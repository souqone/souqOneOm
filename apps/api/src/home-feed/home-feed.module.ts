import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { FeedProjectionService } from './feed-projection.service';
import { FeedProjectionWorker } from './feed-projection.worker';
import { FeedScoreService } from './feed-score.service';
import { FeedDriftCheckService } from './feed-drift-check.service';
import { FeedRetentionService } from './feed-retention.service';
import { FeedSellerStatsService } from './feed-seller-stats.service';
import { FEED_PROJECTION_QUEUE } from './home-feed.constants';
import { FeedSessionStore } from './session/feed-session.store';
import { OperatorLiveModule } from '../operators/operator-live.module';
import { FeedCandidatesRepository } from './api/feed-candidates.repository';
import { FeedCardsService } from './api/feed-cards.service';
import { FeedInterestsService } from './api/feed-interests.service';
import { FeedLocationService } from './api/feed-location.service';
import { FeedModulesService } from './api/feed-modules.service';
import { FeedNewCountService } from './api/feed-new-count.service';
import { HomeFeedController } from './api/home-feed.controller';
import { HomeFeedService } from './api/home-feed.service';
import { FeedEngagementListener } from './events/feed-engagement.listener';
import { FeedEventsController } from './events/feed-events.controller';
import { FeedInterestsWriter } from './events/feed-interests.writer';
import { FeedDeviceMergeService } from './personalization/feed-device-merge.service';
import { FeedPersonalizationController } from './personalization/feed-personalization.controller';
import { FeedPersonalizationService } from './personalization/feed-personalization.service';
import { FeedEventsService } from './events/feed-events.service';
import { FeedStatsBuffer } from './events/feed-stats.buffer';
import { SimilarLogWriter } from './events/similar-log.writer';

/**
 * Smart home feed, server data (phase 1): keeps feed_items in step with the
 * listing tables, re-scores it every 15 minutes and works out seller reply
 * stats nightly, checks it against the listing tables daily and deletes old
 * stats and searches. Exports the queue so the outbox relay can enqueue to it.
 * Phase 2 adds GET /home/feed and its Redis page sessions.
 * Phase 3 adds POST /events and the daily stats it and the favourite and
 * chat services feed (HOME_FEED_EVENTS_DISABLED turns recording off).
 * The similar rows (SimilarModule) draw their cards and keep their log here.
 */
@Module({
  imports: [BullModule.registerQueue({ name: FEED_PROJECTION_QUEUE }), OperatorLiveModule],
  controllers: [HomeFeedController, FeedEventsController, FeedPersonalizationController],
  providers: [
    FeedProjectionService,
    FeedProjectionWorker,
    FeedScoreService,
    FeedSellerStatsService,
    FeedDriftCheckService,
    FeedRetentionService,
    FeedSessionStore,
    FeedCandidatesRepository,
    FeedLocationService,
    FeedInterestsService,
    FeedCardsService,
    FeedModulesService,
    HomeFeedService,
    FeedNewCountService,
    FeedStatsBuffer,
    FeedEventsService,
    FeedInterestsWriter,
    FeedDeviceMergeService,
    FeedPersonalizationService,
    FeedEngagementListener,
    SimilarLogWriter,
  ],
  exports: [BullModule, FeedProjectionService, FeedCardsService, SimilarLogWriter],
})
export class HomeFeedModule {}
