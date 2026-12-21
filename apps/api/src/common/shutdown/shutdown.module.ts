import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { FEED_PROJECTION_QUEUE } from '../../home-feed/home-feed.constants';
import {
  PAYMENT_DLQ,
  PAYMENT_WEBHOOK_QUEUE,
} from '../../payments/payment-webhook.processor';
import {
  SEARCH_SYNC_QUEUE,
  ShutdownOrchestrator,
} from './shutdown-orchestrator.service';

@Module({
  imports: [
    BullModule.registerQueue(
      { name: SEARCH_SYNC_QUEUE },
      { name: FEED_PROJECTION_QUEUE },
      { name: PAYMENT_WEBHOOK_QUEUE },
      { name: PAYMENT_DLQ },
    ),
  ],
  providers: [ShutdownOrchestrator],
})
export class ShutdownModule {}
