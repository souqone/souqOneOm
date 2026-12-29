export const SIMILAR_DEFAULT_LIMIT = 8;
export const SIMILAR_MAX_LIMIT = 12;
/** Ads read from each pool, best by the home's own score first. */
export const SIMILAR_POOL_SIZE = 100;
/** Ranked ads kept, so that a row stays full after the viewer's own and blocked ads leave it. */
export const SIMILAR_KEPT = 30;
export const SIMILAR_PER_SELLER = 2;
export const SIMILAR_CACHE_TTL_SECONDS = 5 * 60;
/** Stored with every serving, so the stats of two rule sets are never added together. */
export const SIMILAR_VERSION = 'similar-v2';
export const SIMILAR_CACHE_PREFIX = 'similar:v2';
