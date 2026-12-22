/**
 * Standalone reindex — thin wrapper around SearchReindexService.reindex().
 * Uses the SAME code path as the admin endpoint POST /search/reindex, so it applies
 * the same visibility rules (ACTIVE, not hidden by owner status or moderation, owner ACTIVE).
 * Usage: npx ts-node -r dotenv/config src/search/reindex.standalone.ts
 */
import { Logger } from '@nestjs/common';
import { SearchReindexService } from './search-reindex.service';

export interface ReindexContext {
  get(token: typeof SearchReindexService): Pick<SearchReindexService, 'reindex'>;
  close(): Promise<void>;
}

/** Runs one full reindex and returns the process exit code. */
export async function runStandaloneReindex(
  createContext: () => Promise<ReindexContext>,
  logger: Pick<Logger, 'log' | 'error'> = new Logger('ReindexStandalone'),
): Promise<number> {
  let context: ReindexContext | undefined;
  try {
    context = await createContext();
    const result = await context.get(SearchReindexService).reindex();
    logger.log(`Reindex complete: ${JSON.stringify(result.counts)} stale_removed=${result.staleRemoved}`);
    return 0;
  } catch (err) {
    logger.error(`Reindex failed: ${(err as Error).message}`);
    return 1;
  } finally {
    await context?.close().catch(() => undefined);
  }
}

if (require.main === module) {
  void (async () => {
    const { NestFactory } = await import('@nestjs/core');
    const { AppModule } = await import('../app.module');
    const code = await runStandaloneReindex(() =>
      NestFactory.createApplicationContext(AppModule, { logger: ['log', 'warn', 'error'] }),
    );
    process.exit(code);
  })();
}
