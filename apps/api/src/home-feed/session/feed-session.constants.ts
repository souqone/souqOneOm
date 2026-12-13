/**
 * Smart home feed session (plan 4.4 "النسخة الثابتة", contract R6, G20).
 *
 * A session is a fixed, ordered list of card keys for one viewer and one
 * tab. Pages are read from it by offset, so a re-score while the user
 * scrolls can never repeat or skip a listing.
 */

/** How many cards one batch holds (about 300, plan 4.4). */
export const FEED_SESSION_BATCH_SIZE = 300;

/** A session lives 30 minutes from its last use (contract: 410 after 30 idle minutes). */
export const FEED_SESSION_TTL_SECONDS = 30 * 60;

/**
 * Safety cap on one session's length. Past it the session reports the end
 * of the feed instead of growing in Redis forever. At today's listing
 * counts a real scroll never gets near it.
 */
export const FEED_SESSION_MAX_ENTRIES = 6000;

/** Page size bounds from the contract (limit 10..30, default 20). */
export const FEED_PAGE_LIMIT_MIN = 10;
export const FEED_PAGE_LIMIT_MAX = 30;
export const FEED_PAGE_LIMIT_DEFAULT = 20;

/** Longest cursor the server will even try to read. */
export const FEED_CURSOR_MAX_LENGTH = 512;

export const FEED_SECTIONS = ['all', 'cars', 'buses', 'equipment', 'parts', 'services', 'operators'] as const;
export type FeedTab = (typeof FEED_SECTIONS)[number];

export function isFeedTab(value: unknown): value is FeedTab {
  return typeof value === 'string' && (FEED_SECTIONS as readonly string[]).includes(value);
}

export const FEED_SESSION_KEY_PREFIX = 'home:feed:s';
