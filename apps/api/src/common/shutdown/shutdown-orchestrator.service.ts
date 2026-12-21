import { Inject, Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { FEED_PROJECTION_QUEUE } from '../../home-feed/home-feed.constants';
import {
  PAYMENT_DLQ,
  PAYMENT_WEBHOOK_QUEUE,
} from '../../payments/payment-webhook.processor';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { SEARCH_SYNC_QUEUE } from '../../search/search.constants';

export interface ClosableQueue {
  close(): Promise<void>;
}

export type ShutdownRedis = Pick<RedisService, 'close'>;
export type ShutdownPrisma = Pick<PrismaService, '$disconnect'>;

@Injectable()
export class ShutdownOrchestrator implements OnApplicationShutdown {
  private readonly logger = new Logger(ShutdownOrchestrator.name);

  constructor(
    @InjectQueue(SEARCH_SYNC_QUEUE) private readonly searchSyncQueue: ClosableQueue,
    @InjectQueue(FEED_PROJECTION_QUEUE) private readonly feedProjectionQueue: ClosableQueue,
    @InjectQueue(PAYMENT_WEBHOOK_QUEUE) private readonly paymentWebhookQueue: ClosableQueue,
    @InjectQueue(PAYMENT_DLQ) private readonly paymentDlqQueue: ClosableQueue,
    @Inject(RedisService) private readonly redis: ShutdownRedis,
    @Inject(PrismaService) private readonly prisma: ShutdownPrisma,
  ) {}

  async onApplicationShutdown(signal?: string): Promise<void> {
    this.logger.log(`Starting ordered shutdown${signal ? ` (${signal})` : ''}...`);

    const queues: Array<{ name: string; queue: ClosableQueue }> = [
      { name: SEARCH_SYNC_QUEUE, queue: this.searchSyncQueue },
      { name: FEED_PROJECTION_QUEUE, queue: this.feedProjectionQueue },
      { name: PAYMENT_WEBHOOK_QUEUE, queue: this.paymentWebhookQueue },
      { name: PAYMENT_DLQ, queue: this.paymentDlqQueue },
    ];

    for (const { name, queue } of queues) {
      await this.closeStep(`close Bull queue ${name}`, `Closed Bull queue: ${name}`, () =>
        queue.close(),
      );
    }
    await this.closeStep('close Redis connections', 'Closed Redis connections', () =>
      this.redis.close(),
    );
    await this.closeStep('disconnect Prisma client', 'Disconnected Prisma client', () =>
      this.prisma.$disconnect(),
    );

    this.logger.log('Ordered shutdown complete');
  }

  /** A failed step is logged and skipped so the remaining resources still close. */
  private async closeStep(action: string, done: string, close: () => Promise<void>): Promise<void> {
    try {
      await close();
      this.logger.log(done);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Failed to ${action}: ${message}`);
    }
  }
}
