import { Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { RedisService } from '../../redis/redis.service';
import {
  FEED_SESSION_KEY_PREFIX,
  FEED_SESSION_MAX_ENTRIES,
  FEED_SESSION_TTL_SECONDS,
  FeedTab,
} from './feed-session.constants';
import { SessionLayout } from './feed-page';

/**
 * Redis store for smart home feed sessions (plan 4.4, contract R6, G20).
 *
 * Layout in Redis, both keys sharing one hash tag so they stay together:
 * - home:feed:s:{id}:items  LIST of "L|KEY" or "S|KEY" (large/small + card key)
 * - home:feed:s:{id}:meta   HASH of viewer, tab, location, ranking state, flags
 *
 * Both keys expire 30 minutes after the last read or write.
 *
 * Every method tells "Redis is down" apart from "this session is gone",
 * because the first means serve the global order (plan 4.6) and the second
 * means 410 FEED_SESSION_EXPIRED. The shared RedisService helpers return
 * null for both, so this store talks to the client directly.
 */

export interface FeedSessionEntry {
  key: string;
  layout: SessionLayout;
}

/** Who a session belongs to. A cursor only works for the viewer who opened it. */
export type FeedViewer = { kind: 'user'; id: string } | { kind: 'device'; id: string } | { kind: 'anonymous' };

export interface NewFeedSession<S> {
  viewer: FeedViewer;
  section: FeedTab;
  /** Where the ranking placed the viewer, kept so later batches use the same place. */
  location: unknown;
  /** Slot rule state at the end of the stored entries, for the next batch (G20). */
  state: S;
  entries: FeedSessionEntry[];
  /** True when the ranking had nothing more to give: no next batch will be built. */
  exhausted: boolean;
  personalized: boolean;
  weightsVersion: string;
}

export interface FeedSessionMeta<S> {
  id: string;
  section: FeedTab;
  location: unknown;
  state: S;
  exhausted: boolean;
  personalized: boolean;
  weightsVersion: string;
  createdAt: string;
  length: number;
}

export type FeedSessionLookup<S> =
  | { status: 'ok'; session: FeedSessionMeta<S> }
  | { status: 'expired' }
  | { status: 'wrong_viewer' }
  | { status: 'unavailable' };

export type AppendResult = 'appended' | 'conflict' | 'expired' | 'unavailable';

const APPEND_SCRIPT = `
if redis.call('EXISTS', KEYS[2]) == 0 then return -1 end
if redis.call('LLEN', KEYS[1]) ~= tonumber(ARGV[1]) then return 0 end
for i = 5, #ARGV do redis.call('RPUSH', KEYS[1], ARGV[i]) end
redis.call('HSET', KEYS[2], 'state', ARGV[3], 'exhausted', ARGV[4])
redis.call('EXPIRE', KEYS[1], ARGV[2])
redis.call('EXPIRE', KEYS[2], ARGV[2])
return 1
`;

export function viewerTag(viewer: FeedViewer): string {
  return viewer.kind === 'anonymous' ? 'a' : `${viewer.kind === 'user' ? 'u' : 'd'}:${viewer.id}`;
}

export function encodeEntry(entry: FeedSessionEntry): string {
  return `${entry.layout === 'large' ? 'L' : 'S'}|${entry.key}`;
}

export function decodeEntry(raw: string): FeedSessionEntry | null {
  const sep = raw.indexOf('|');
  if (sep !== 1) return null;
  const tag = raw[0];
  const key = raw.slice(2);
  if ((tag !== 'L' && tag !== 'S') || key.length === 0) return null;
  return { key, layout: tag === 'L' ? 'large' : 'small' };
}

@Injectable()
export class FeedSessionStore {
  private readonly logger = new Logger(FeedSessionStore.name);

  constructor(private readonly redis: RedisService) {}

  static keys(id: string): { items: string; meta: string } {
    return {
      items: `${FEED_SESSION_KEY_PREFIX}:{${id}}:items`,
      meta: `${FEED_SESSION_KEY_PREFIX}:{${id}}:meta`,
    };
  }

  static newId(): string {
    return randomBytes(16).toString('base64url');
  }

  /** True only while the shared Redis client is connected and ready. */
  isAvailable(): boolean {
    const client = this.redis.getClient?.();
    return !!client && client.status === 'ready';
  }

  /** Creates a session. Returns its id, or null when Redis can't take it. */
  async create<S>(input: NewFeedSession<S>): Promise<string | null> {
    if (!this.isAvailable()) return null;
    const id = FeedSessionStore.newId();
    const { items, meta } = FeedSessionStore.keys(id);
    const entries = input.entries.slice(0, FEED_SESSION_MAX_ENTRIES);
    const exhausted = input.exhausted || input.entries.length >= FEED_SESSION_MAX_ENTRIES;
    try {
      const multi = this.redis.getClient().multi();
      multi.hset(meta, {
        viewer: viewerTag(input.viewer),
        section: input.section,
        location: JSON.stringify(input.location ?? null),
        state: JSON.stringify(input.state ?? null),
        exhausted: exhausted ? '1' : '0',
        personalized: input.personalized ? '1' : '0',
        weightsVersion: input.weightsVersion,
        createdAt: new Date().toISOString(),
      });
      if (entries.length > 0) multi.rpush(items, ...entries.map(encodeEntry));
      multi.expire(meta, FEED_SESSION_TTL_SECONDS);
      multi.expire(items, FEED_SESSION_TTL_SECONDS);
      const results = await multi.exec();
      if (!results || results.some(([err]) => err)) return null;
      return id;
    } catch (err) {
      this.logger.warn(`feed session create failed: ${(err as Error).message}`);
      return null;
    }
  }

  /**
   * Opens a session for a page read and pushes its expiry 30 minutes on.
   * A session that belongs to another viewer is reported as such, so the
   * caller can answer INVALID_CURSOR without saying whether it exists.
   */
  async open<S>(id: string, viewer: FeedViewer): Promise<FeedSessionLookup<S>> {
    if (!this.isAvailable()) return { status: 'unavailable' };
    const { items, meta } = FeedSessionStore.keys(id);
    try {
      const results = await this.redis
        .getClient()
        .multi()
        .hgetall(meta)
        .llen(items)
        .expire(meta, FEED_SESSION_TTL_SECONDS)
        .expire(items, FEED_SESSION_TTL_SECONDS)
        .exec();
      if (!results || results.some(([err]) => err)) return { status: 'unavailable' };
      const fields = results[0][1] as Record<string, string>;
      const length = Number(results[1][1]);
      if (!fields || Object.keys(fields).length === 0) return { status: 'expired' };
      if (fields.viewer !== viewerTag(viewer)) return { status: 'wrong_viewer' };
      return {
        status: 'ok',
        session: {
          id,
          section: fields.section as FeedTab,
          location: safeParse(fields.location),
          state: safeParse(fields.state) as S,
          exhausted: fields.exhausted === '1',
          personalized: fields.personalized === '1',
          weightsVersion: fields.weightsVersion ?? '',
          createdAt: fields.createdAt ?? '',
          length,
        },
      };
    } catch (err) {
      this.logger.warn(`feed session open failed: ${(err as Error).message}`);
      return { status: 'unavailable' };
    }
  }

  /** Entries from offset, at most count. null when Redis fails mid-read. */
  async readEntries(id: string, offset: number, count: number): Promise<FeedSessionEntry[] | null> {
    if (count <= 0) return [];
    if (!this.isAvailable()) return null;
    try {
      const raw = await this.redis
        .getClient()
        .lrange(FeedSessionStore.keys(id).items, offset, offset + count - 1);
      return raw.map(decodeEntry).filter((e): e is FeedSessionEntry => e !== null);
    } catch (err) {
      this.logger.warn(`feed session read failed: ${(err as Error).message}`);
      return null;
    }
  }

  /** Every key already in the session, so the next batch can leave them out (G20). */
  async readAllKeys(id: string): Promise<Set<string> | null> {
    if (!this.isAvailable()) return null;
    try {
      const raw = await this.redis.getClient().lrange(FeedSessionStore.keys(id).items, 0, -1);
      const keys = new Set<string>();
      for (const r of raw) {
        const e = decodeEntry(r);
        if (e) keys.add(e.key);
      }
      return keys;
    } catch (err) {
      this.logger.warn(`feed session read failed: ${(err as Error).message}`);
      return null;
    }
  }

  /**
   * Adds the next batch (G20). It only lands if the session still has the
   * length the caller built it for, so two pages asked at the same moment
   * can't both add a batch. The loser gets "conflict" and simply reads
   * again.
   */
  async appendBatch<S>(
    id: string,
    expectedLength: number,
    entries: FeedSessionEntry[],
    state: S,
    exhausted: boolean,
  ): Promise<AppendResult> {
    if (!this.isAvailable()) return 'unavailable';
    const room = Math.max(0, FEED_SESSION_MAX_ENTRIES - expectedLength);
    const toAdd = entries.slice(0, room);
    const done = exhausted || expectedLength + entries.length >= FEED_SESSION_MAX_ENTRIES;
    if (done && entries.length > room) {
      this.logger.warn(`feed session ${id} reached ${FEED_SESSION_MAX_ENTRIES} entries; ending it`);
    }
    const { items, meta } = FeedSessionStore.keys(id);
    try {
      const result = await this.redis
        .getClient()
        .eval(
          APPEND_SCRIPT,
          2,
          items,
          meta,
          String(expectedLength),
          String(FEED_SESSION_TTL_SECONDS),
          JSON.stringify(state ?? null),
          done ? '1' : '0',
          ...toAdd.map(encodeEntry),
        );
      if (result === 1) return 'appended';
      if (result === 0) return 'conflict';
      return 'expired';
    } catch (err) {
      this.logger.warn(`feed session append failed: ${(err as Error).message}`);
      return 'unavailable';
    }
  }

  /** Drops a session, for pull to refresh. Best effort. */
  async drop(id: string): Promise<void> {
    if (!this.isAvailable()) return;
    const { items, meta } = FeedSessionStore.keys(id);
    try {
      await this.redis.getClient().del(items, meta);
    } catch {
      /* the keys expire on their own */
    }
  }
}

function safeParse(raw: string | undefined): unknown {
  if (raw === undefined) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
