import { Module } from '@nestjs/common';
import { HomeFeedModule } from '../../home-feed/home-feed.module';
import { PaymentsModule } from '../../payments/payments.module';
import { SearchModule } from '../../search/search.module';
import { ShutdownOrchestrator } from './shutdown-orchestrator.service';

@Module({
  imports: [SearchModule, HomeFeedModule, PaymentsModule],
  providers: [ShutdownOrchestrator],
})
export class ShutdownModule {}
