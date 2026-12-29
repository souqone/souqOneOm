import { Module } from '@nestjs/common';
import { HomeFeedModule } from '../home-feed/home-feed.module';
import { SimilarStatsController } from './similar-stats.controller';
import { SimilarStatsService } from './similar-stats.service';
import { SimilarController } from './similar.controller';
import { SimilarService } from './similar.service';

/** The row of similar ads under every ad, and what it is worth. */
@Module({
  imports: [HomeFeedModule],
  controllers: [SimilarController, SimilarStatsController],
  providers: [SimilarService, SimilarStatsService],
})
export class SimilarModule {}
