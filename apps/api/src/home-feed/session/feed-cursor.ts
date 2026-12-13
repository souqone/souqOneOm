import { FEED_CURSOR_MAX_LENGTH, FeedTab, isFeedTab } from './feed-session.constants';

/**
 * Opaque page cursor for GET /api/v1/home/feed.
 *
 * Two kinds:
 * - "s" (session): a session id plus the offset of the next card in it.
 * - "g" (global): used only when Redis is down (plan 4.6). It is a keyset
 *   position in the global order (baseScore desc, key asc), so pages still
 *   move forward without a session. Duplicates are possible in this mode if
 *   scores change mid-scroll; that is the accepted cost of Redis being down.
 *
 * Nothing in a cursor is secret. A tampered offset only moves the reader
 * inside their own session, and the session itself is bound to its viewer.
 */
export type FeedCursor =
  | { kind: 's'; sessionId: string; section: FeedTab; offset: number }
  | { kind: 'g'; section: FeedTab; score: number; key: string };

const CURSOR_VERSION = 1;
const SESSION_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const FEED_KEY_RE = /^[A-Z_]{2,32}:[A-Za-z0-9_-]{1,64}$/;

export function encodeFeedCursor(cursor: FeedCursor): string {
  const body =
    cursor.kind === 's'
      ? { v: CURSOR_VERSION, k: 's', i: cursor.sessionId, c: cursor.section, o: cursor.offset }
      : { v: CURSOR_VERSION, k: 'g', c: cursor.section, s: cursor.score, y: cursor.key };
  return Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
}

/** Returns null for anything that is not a cursor this server wrote. */
export function decodeFeedCursor(raw: unknown): FeedCursor | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > FEED_CURSOR_MAX_LENGTH) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(raw)) return null;

  let body: unknown;
  try {
    body = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  if (b.v !== CURSOR_VERSION || !isFeedTab(b.c)) return null;

  if (b.k === 's') {
    if (typeof b.i !== 'string' || !SESSION_ID_RE.test(b.i)) return null;
    if (typeof b.o !== 'number' || !Number.isSafeInteger(b.o) || b.o < 0) return null;
    return { kind: 's', sessionId: b.i, section: b.c, offset: b.o };
  }
  if (b.k === 'g') {
    if (typeof b.s !== 'number' || !Number.isFinite(b.s)) return null;
    if (typeof b.y !== 'string' || !FEED_KEY_RE.test(b.y)) return null;
    return { kind: 'g', section: b.c, score: b.s, key: b.y };
  }
  return null;
}
