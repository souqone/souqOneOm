import { OnQueueFailed, Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { FeedProjectionService } from './feed-projection.service';
import {
  FEED_PROJECTION_JOB,
  FEED_PROJECTION_QUEUE,
  isFeedEntityType,
} from './home-feed.constants';

export interface FeedProjectionJobData {
  entityType: string;
  entityId: string;
  /** Outbox action; not used to decide anything, the row in the database decides. */
  action?: string;
  eventId?: string;
}

@Processor(FEED_PROJECTION_QUEUE)
export class FeedProjectionWorker {
  private readonly logger = new Logger(FeedProjectionWorker.name);

  constructor(private readonly projection: FeedProjectionService) {}

  @OnQueueFailed()
  onFailed(job: Job<FeedProjectionJobData>, err: Error) {
    const attempts = job.opts?.attempts ?? 1;
    if (job.attemptsMade < attempts) return;
    const { entityType, entityId } = job.data ?? ({} as FeedProjectionJobData);
    this.logger.error(
      `FEED_PROJECTION_FAILED entityType=${entityType} entityId=${entityId} attempts=${job.attemptsMade} error=${err?.message}`,
    );
  }

  @Process(FEED_PROJECTION_JOB)
  async handle(job: Job<FeedProjectionJobData>) {
    const { entityType, entityId } = job.data ?? ({} as FeedProjectionJobData);
    if (!isFeedEntityType(entityType) || typeof entityId !== 'string' || !entityId) {
      this.logger.warn(`FeedProjectionWorker: skipped job ${job.id} (entityType=${entityType})`);
      return;
    }
    return this.projection.project(entityType, entityId);
  }
}
