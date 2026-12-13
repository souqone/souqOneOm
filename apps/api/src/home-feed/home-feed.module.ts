import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { FeedProjectionService } from './feed-projection.service';
import { FeedProjectionWorker } from './feed-projection.worker';
import { FEED_PROJECTION_QUEUE } from './home-feed.constants';

/**
 * Smart home feed, server data (phase 1): keeps feed_items in step with the
 * listing tables. Exports the queue so the outbox relay can enqueue to it.
 */
@Module({
  imports: [BullModule.registerQueue({ name: FEED_PROJECTION_QUEUE })],
  providers: [FeedProjectionService, FeedProjectionWorker],
  exports: [BullModule, FeedProjectionService],
})
export class HomeFeedModule {}
