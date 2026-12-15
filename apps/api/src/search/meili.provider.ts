import { Logger, Provider } from '@nestjs/common';

export const MEILI_CLIENT = 'MEILI_CLIENT';

/**
 * Meilisearch client factory provider — singleton instance.
 * Uses dynamic import() because the meilisearch package is ESM-only.
 * Reads MEILI_HOST and MEILI_API_KEY from environment variables.
 */
// Preserve dynamic import — prevents tsc from converting to require()
const importDynamic = new Function('modulePath', 'return import(modulePath)');

type MeilisearchCtor = new (config: { host: string; apiKey: string }) => unknown;

const MEILI_CTOR_CACHE_KEY = Symbol.for('souqone.meilisearch.ctor');

async function loadMeilisearchCtor(): Promise<MeilisearchCtor> {
  const g = globalThis as Record<symbol, MeilisearchCtor | undefined>;
  if (!g[MEILI_CTOR_CACHE_KEY]) {
    const mod = (await importDynamic('meilisearch')) as { Meilisearch: MeilisearchCtor };
    g[MEILI_CTOR_CACHE_KEY] = mod.Meilisearch;
  }
  return g[MEILI_CTOR_CACHE_KEY]!;
}

export const MeiliProvider: Provider = {
  provide: MEILI_CLIENT,
  useFactory: async () => {
    const logger = new Logger('MeiliProvider');
    const host = process.env.MEILI_HOST;
    if (!host) {
      logger.warn('MEILI_HOST not set — Meilisearch disabled');
      return null;
    }
    const configuredKey = process.env.MEILI_API_KEY || process.env.MEILI_MASTER_KEY;
    if (!configuredKey && process.env.NODE_ENV === 'production') {
      logger.error('MEILI_API_KEY / MEILI_MASTER_KEY not set in production — Meilisearch disabled');
      return null;
    }
    // Dev-only fallback: the public docker-compose key, never used in production.
    const apiKey = configuredKey || 'carone_meili_master_key_2024';
    const Meilisearch = await loadMeilisearchCtor();
    const client = new Meilisearch({ host, apiKey });
    logger.log(`Meilisearch client initialized: ${host}`);
    return client;
  },
};
