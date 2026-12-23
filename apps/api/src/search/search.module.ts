import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { MeiliProvider } from './meili.provider';
import { SEARCH_SYNC_QUEUE, SEARCH_SYNC_QUEUE_SETTINGS } from './search.constants';
import { SearchService } from './search.service';
import { SearchController } from './search.controller';
import { OutboxCleanupService } from './outbox-cleanup.service';
import { OutboxRelayService } from './outbox-relay.service';
import { SearchSyncWorker } from './search-sync.worker';
import { SearchDriftCheckService } from './search-drift-check.service';
import { SearchReindexService } from './search-reindex.service';
import { HomeFeedModule } from '../home-feed/home-feed.module';
import { OperatorLiveModule } from '../operators/operator-live.module';
import { PartMakesModule } from '../parts/part-makes.module';

/**
 * SearchModule is global — SearchService can be injected anywhere
 * without importing the module in each feature module.
 */
@Global()
@Module({
  imports: [
    BullModule.registerQueue({
      name: SEARCH_SYNC_QUEUE,
      settings: SEARCH_SYNC_QUEUE_SETTINGS,
    }),
    // The outbox relay also feeds the home feed projection queue.
    HomeFeedModule,
    OperatorLiveModule,
    PartMakesModule,
  ],
  controllers: [SearchController],
  providers: [
    MeiliProvider,
    SearchService,
    OutboxCleanupService,
    OutboxRelayService,
    SearchSyncWorker,
    SearchDriftCheckService,
    SearchReindexService,
  ],
  exports: [BullModule, SearchService],
})
export class SearchModule {}
