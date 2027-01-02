import type { CatalogFixOps } from './catalog-fix';
import { CATALOG_FIX_GULF_OPS } from './catalog-fix.gulf.ops';
import { CATALOG_FIX_OPS } from './catalog-fix.ops';

/** The live fix, in the order it runs. The last step ends where the seed file is. */
export const CATALOG_FIX_STEPS: CatalogFixOps[] = [CATALOG_FIX_OPS, CATALOG_FIX_GULF_OPS];
