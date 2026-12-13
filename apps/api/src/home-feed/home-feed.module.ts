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
import { FeedCandidatesRepository } from './api/feed-candidates.repository';
import { FeedInterestsService } from './api/feed-interests.service';
import { FeedLocationService } from './api/feed-location.service';
import { FeedNewCountService } from './api/feed-new-count.service';
import { HomeFeedController } from './api/home-feed.controller';
import { HomeFeedService } from './api/home-feed.service';

/**
 * Smart home feed, server data (phase 1): keeps feed_items in step with the
 * listing tables, re-scores it every 15 minutes and works out seller reply
 * stats nightly, checks it against the listing tables daily and deletes old
 * stats and searches. Exports the queue so the outbox relay can enqueue to it.
 * Phase 2 adds GET /home/feed and its Redis page sessions, off behind
 * HOME_FEED_V2_ENABLED and HOME_FEED_V2_ALLOWLIST.
 */
@Module({
  imports: [BullModule.registerQueue({ name: FEED_PROJECTION_QUEUE })],
  controllers: [HomeFeedController],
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
    HomeFeedService,
    FeedNewCountService,
  ],
  exports: [BullModule, FeedProjectionService],
})
export class HomeFeedModule {}
