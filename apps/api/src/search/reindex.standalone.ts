/**
 * Standalone reindex — thin wrapper around SearchService.reindexAll().
 * Uses the SAME code path as the admin endpoint POST /search/reindex, so it applies
 * the same visibility rules (ACTIVE, not hidden by owner status or moderation, owner ACTIVE).
 * Usage: npx ts-node -r dotenv/config src/search/reindex.standalone.ts
 */
import { Logger } from '@nestjs/common';
import { SearchService } from './search.service';

export interface ReindexContext {
  get(token: typeof SearchService): Pick<SearchService, 'reindexAll'>;
  close(): Promise<void>;
}

/** Runs one full reindex through SearchService and returns the process exit code. */
export async function runStandaloneReindex(
  createContext: () => Promise<ReindexContext>,
  logger: Pick<Logger, 'log' | 'error'> = new Logger('ReindexStandalone'),
): Promise<number> {
  let context: ReindexContext | undefined;
  try {
    context = await createContext();
    const result = await context.get(SearchService).reindexAll();
    logger.log(`Reindex complete: ${JSON.stringify(result.counts)}`);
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
