/**
 * One-time live fix of the car catalog (brands -> models -> trims).
 *
 * Dry run (default, changes nothing, prints every change it would make):
 *   node dist/cars/catalog-fix/catalog-fix.standalone.js
 * Apply (only after a database backup and the owner's go-ahead):
 *   node dist/cars/catalog-fix/catalog-fix.standalone.js --apply
 *
 * After --apply, run the search reindex (dist/search/reindex.standalone.js)
 * so search shows the new brand/model names.
 */
import { PrismaClient } from '@prisma/client';
import { formatReport, runCatalogFix } from './catalog-fix';
import { CATALOG_FIX_OPS } from './catalog-fix.ops';

export async function main(argv: string[], prisma: PrismaClient): Promise<number> {
  const apply = argv.includes('--apply');
  try {
    const report = await runCatalogFix(prisma, CATALOG_FIX_OPS, { apply });
    console.log(formatReport(report));
    const a = report.after;
    const e = report.expected;
    if (a.brands !== e.brands || a.models !== e.models || a.trims !== e.trims) {
      console.log(
        `NOTE: totals after (${a.brands}/${a.models}/${a.trims}) differ from the seed ` +
          `(${e.brands}/${e.models}/${e.trims}); see KEPT and MISSING above.`,
      );
    }
    return 0;
  } catch (err) {
    console.error(`Catalog fix failed, nothing was changed: ${(err as Error).message}`);
    return 1;
  } finally {
    await prisma.$disconnect().catch(() => undefined);
  }
}

if (require.main === module) {
  void main(process.argv.slice(2), new PrismaClient()).then((code) => process.exit(code));
}
