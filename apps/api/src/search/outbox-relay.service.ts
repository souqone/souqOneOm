import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { SEARCH_SYNC_JOB_OPTIONS, SEARCH_SYNC_QUEUE, searchSyncRetryDelay } from './search.constants';
import { Queue } from 'bull';
import { InjectQueue } from '@nestjs/bull';
import {
  FEED_PROJECTION_BACKOFF_DELAY_MS,
  FEED_PROJECTION_JOB,
  FEED_PROJECTION_JOB_ATTEMPTS,
  FEED_PROJECTION_QUEUE,
  isFeedEntityType,
  isFeedProjectionEnabled,
} from '../home-feed/home-feed.constants';

interface LockedOutboxEvent {
  id: string;
  entityType: string;
  entityId: string;
  action: string;
  attempts: number;
}

@Injectable()
export class OutboxRelayService {
  private readonly logger = new Logger(OutboxRelayService.name);
  private isProcessing = false;

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(SEARCH_SYNC_QUEUE) private readonly searchSyncQueue: Queue,
    @InjectQueue(FEED_PROJECTION_QUEUE) private readonly feedProjectionQueue: Queue,
  ) {}

  @Cron(CronExpression.EVERY_SECOND)
  async processOutboxEvents() {
    if (this.isProcessing) return;
    this.isProcessing = true;

    // Captured from inside the transaction so the catch block can still see
    // which events were locked even if the transaction itself rolled back.
    let lockedEvents: LockedOutboxEvent[] = [];

    try {
      await this.prisma.$transaction(
        async (tx) => {
          // Find up to 100 pending, due events
          const events = await tx.outboxEvent.findMany({
            where: { status: 'PENDING', availableAt: { lte: new Date() } },
            take: 100,
            orderBy: { createdAt: 'asc' },
          });

          if (events.length === 0) {
            return;
          }

          // Extract ids to lock
          const eventIds = events.map((e) => e.id);

          // Lock these rows for the duration of this transaction to prevent
          // concurrent workers from fetching them. Requires PostgreSQL.
          lockedEvents = await tx.$queryRaw<LockedOutboxEvent[]>`
            SELECT id, "entityType", "entityId", action, attempts
            FROM "outbox_events"
            WHERE id = ANY(${eventIds}::text[]) AND status = 'PENDING' AND "availableAt" <= NOW()
            FOR UPDATE SKIP LOCKED
          `;

          if (lockedEvents.length === 0) {
            return;
          }

          const lockedEventIds = lockedEvents.map((e) => e.id);

          // Enqueue jobs
          const jobs = lockedEvents.map((e) => ({
            name: 'sync-entity',
            data: {
              entityId: e.entityId,
              entityType: e.entityType,
              action: e.action,
              eventId: e.id,
            },
            opts: SEARCH_SYNC_JOB_OPTIONS,
          }));

          await this.searchSyncQueue.addBulk(jobs);

          // Home feed: the same events keep feed_items in step (one job per
          // listing event; the worker reads the row from the database).
          if (isFeedProjectionEnabled()) {
            const feedJobs = lockedEvents
              .filter((e) => isFeedEntityType(e.entityType))
              .map((e) => ({
                name: FEED_PROJECTION_JOB,
                data: { entityId: e.entityId, entityType: e.entityType, action: e.action, eventId: e.id },
                opts: {
                  attempts: FEED_PROJECTION_JOB_ATTEMPTS,
                  backoff: { type: 'exponential', delay: FEED_PROJECTION_BACKOFF_DELAY_MS },
                  removeOnComplete: true,
                },
              }));
            if (feedJobs.length > 0) {
              await this.feedProjectionQueue.addBulk(feedJobs);
            }
          }

          // Mark as completed
          await tx.outboxEvent.updateMany({
            where: { id: { in: lockedEventIds } },
            data: { status: 'COMPLETED', processedAt: new Date() },
          });
        },
        { timeout: 10_000 },
      );
    } catch (error) {
      this.logger.error('Error processing outbox events', error);

      // The transaction rolled back, so the events are still PENDING; tx is dead, hence the plain
      // client. An event is never dropped: enqueueing fails only when Redis or the database is
      // away, and a lost event would leave a hidden listing in search.
      for (const event of lockedEvents) {
        const attempts = event.attempts + 1;
        await this.prisma.outboxEvent
          .update({
            where: { id: event.id },
            data: { attempts, availableAt: new Date(Date.now() + searchSyncRetryDelay(attempts)) },
          })
          .catch((updateErr) =>
            this.logger.error(`Failed to update retry state for OutboxEvent ${event.id}`, updateErr),
          );
      }
    } finally {
      this.isProcessing = false;
    }
  }
}
