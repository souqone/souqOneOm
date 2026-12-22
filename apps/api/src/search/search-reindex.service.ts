import { Injectable } from '@nestjs/common';
import { SearchDriftCheckService } from './search-drift-check.service';
import { SearchService } from './search.service';

export interface FullReindexResult {
  message: string;
  counts: Record<string, number>;
  /** Documents removed because their listing is gone or no longer visible. */
  staleRemoved: number;
}

/** The full reindex: sends the index settings, writes every visible listing, then removes what must no longer be found. */
@Injectable()
export class SearchReindexService {
  constructor(
    private readonly searchService: SearchService,
    private readonly driftCheck: SearchDriftCheckService,
  ) {}

  async reindex(): Promise<FullReindexResult> {
    await this.searchService.configureIndexes();
    const written = await this.searchService.reindexAll();
    const { indexes } = await this.driftCheck.checkAndHeal();
    const failed = indexes.filter((entry) => entry.error !== undefined || entry.staleDeleteUnknown > 0);
    if (failed.length > 0) {
      throw new Error(`Stale documents may remain in: ${failed.map((entry) => entry.index).join(', ')}`);
    }
    return { ...written, staleRemoved: indexes.reduce((sum, entry) => sum + entry.staleRemoved, 0) };
  }
}
