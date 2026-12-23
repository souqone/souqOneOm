export const SEARCH_SYNC_QUEUE = 'search-sync';

const FIRST_RETRY_DELAY_MS = 5_000;
const MAX_RETRY_DELAY_MS = 60_000;

/**
 * Wait before retry n: 5 s, doubling up to one minute. The cap is what brings a pending removal
 * into the index within a minute of Meilisearch (or Redis) coming back, however long it was away.
 */
export function searchSyncRetryDelay(attemptsMade: number): number {
  return Math.min(FIRST_RETRY_DELAY_MS * 2 ** (attemptsMade - 1), MAX_RETRY_DELAY_MS);
}

/** About 24 hours at one retry a minute: by then the nightly drift check has compared the index. */
export const SEARCH_SYNC_JOB_ATTEMPTS = 1440;

/** Attempt that reports a sync as delayed: about five minutes after the first failure. */
export const SEARCH_SYNC_DELAYED_ATTEMPT = 8;

const SEARCH_SYNC_BACKOFF = 'search-sync-capped';

/** `settings` of the Bull queue: the worker looks the named backoff up here. */
export const SEARCH_SYNC_QUEUE_SETTINGS = {
  backoffStrategies: { [SEARCH_SYNC_BACKOFF]: searchSyncRetryDelay },
};

/** Options of every search sync job, whoever enqueues it. */
export const SEARCH_SYNC_JOB_OPTIONS = {
  attempts: SEARCH_SYNC_JOB_ATTEMPTS,
  backoff: { type: SEARCH_SYNC_BACKOFF },
  removeOnComplete: true,
};
