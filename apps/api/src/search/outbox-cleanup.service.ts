import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';

/** Processed events are read by nobody; a week of them is kept to look into a problem. */
export const OUTBOX_RETENTION_DAYS = 7;

/** Rows a single statement deletes, so the first run after months does not hold the table. */
const DELETE_BATCH_SIZE = 5000;

/**
 * Deletes the outbox events that were handed to the queues more than a week ago. An event still
 * waiting is never touched, however old it is.
 */
@Injectable()
export class OutboxCleanupService {
  private readonly logger = new Logger(OutboxCleanupService.name);

  constructor(private readonly prisma: PrismaService) {}

  @Cron('20 4 * * *', { name: 'outbox-cleanup', timeZone: 'Africa/Cairo' })
  async runNightly(): Promise<void> {
    try {
      this.logger.log(`OUTBOX_CLEANUP_DONE deleted=${await this.deleteProcessed()}`);
    } catch (err) {
      this.logger.error(`OUTBOX_CLEANUP_FAILED ${(err as Error).message}`);
    }
  }

  async deleteProcessed(now = new Date()): Promise<number> {
    const processedBefore = new Date(now.getTime() - OUTBOX_RETENTION_DAYS * 86_400_000);
    let deleted = 0;
    let batch: { count: number };
    do {
      batch = await this.prisma.outboxEvent.deleteMany({
        where: { status: 'COMPLETED', processedAt: { lt: processedBefore } },
        limit: DELETE_BATCH_SIZE,
      });
      deleted += batch.count;
    } while (batch.count === DELETE_BATCH_SIZE);
    return deleted;
  }
}
