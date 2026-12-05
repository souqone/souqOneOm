import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { MeiliProvider } from './meili.provider';
import { SearchService } from './search.service';
import { SearchController } from './search.controller';
import { OutboxRelayService } from './outbox-relay.service';
import { SearchSyncWorker } from './search-sync.worker';
import { SearchDriftCheckService } from './search-drift-check.service';

/**
 * SearchModule is global — SearchService can be injected anywhere
 * without importing the module in each feature module.
 */
@Global()
@Module({
  imports: [
    BullModule.registerQueue({
      name: 'search-sync',
    }),
  ],
  controllers: [SearchController],
  providers: [MeiliProvider, SearchService, OutboxRelayService, SearchSyncWorker, SearchDriftCheckService],
  exports: [SearchService],
})
export class SearchModule {}
