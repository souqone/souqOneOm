/**
 * One-time live fix of the car catalog (brands -> models -> trims).
 *
 * Dry run (default, changes nothing, prints every change it would make):
 *   node dist/cars/catalog-fix/catalog-fix.standalone.js
 * Apply (only after a database backup and the owner's go-ahead):
 *   node dist/cars/catalog-fix/catalog-fix.standalone.js --apply
 *
 * After --apply the cars catalog cache is cleared here. Then run the search reindex
 * (dist/search/reindex.standalone.js) and the home feed fill
 * (dist/home-feed/feed-backfill.standalone.js): listings and parts get their new
 * brand and model names without an outbox event.
 */
import { PrismaClient } from '@prisma/client';
import { RedisService } from '../../redis/redis.service';
import { formatReport, runCatalogFix } from './catalog-fix';
import { CATALOG_FIX_STEPS } from './catalog-fix.steps';

/** CarsService keeps brands, models and trims under `cars:*` for up to an hour. */
const CATALOG_CACHE_PATTERN = 'cars:*';

/** Exit code when the catalog was fixed but its cache could not be cleared. */
export const CACHE_NOT_CLEARED = 2;

/** Drops the cached catalog so the app reads the fixed one. Returns false when Redis was not reachable. */
export async function clearCatalogCache(redis: RedisService): Promise<boolean> {
  await redis.onModuleInit();
  try {
    if (!redis.isReady()) return false;
    await redis.delPattern(CATALOG_CACHE_PATTERN);
    return redis.isReady();
  } finally {
    await redis.close();
  }
}

export async function main(
  argv: string[],
  prisma: PrismaClient,
  redis: RedisService,
): Promise<number> {
  const apply = argv.includes('--apply');
  try {
    const report = await runCatalogFix(prisma, CATALOG_FIX_STEPS, { apply });
    console.log(formatReport(report));
    const a = report.after;
    const e = report.expected;
    if (a.brands !== e.brands || a.models !== e.models || a.trims !== e.trims) {
      console.log(
        `NOTE: totals after (${a.brands}/${a.models}/${a.trims}) differ from the seed ` +
          `(${e.brands}/${e.models}/${e.trims}); see KEPT and MISSING above.`,
      );
    }
  } catch (err) {
    console.error(`Catalog fix failed, nothing was changed: ${(err as Error).message}`);
    return 1;
  } finally {
    await prisma.$disconnect().catch(() => undefined);
  }
  if (!apply) return 0;
  if (await clearCatalogCache(redis)) {
    console.log('Catalog cache cleared.');
    return 0;
  }
  console.error(
    'The catalog is fixed, but its cache was NOT cleared (Redis unreachable): the app shows the old ' +
      'catalog for up to an hour. Run --apply again once Redis is back; it changes nothing else.',
  );
  return CACHE_NOT_CLEARED;
}

if (require.main === module) {
  void main(process.argv.slice(2), new PrismaClient(), new RedisService()).then((code) =>
    process.exit(code),
  );
}
