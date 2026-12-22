import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import Redis, { RedisOptions } from 'ioredis';
import { userOnlineKey } from './presence.helper';

/** Grows with each try and never gives up: a Redis restart must not turn the cache off for good. */
const reconnectDelay = (attempt: number) => Math.min(attempt * 200, 2000);

/**
 * How many single keys an outage remembers (about 1 MB). A cached ad lives 10 minutes, so by the time
 * this many others were edited the oldest one has expired by itself. The patterns are a fixed few.
 */
export const MAX_MISSED_KEYS = 10_000;

@Injectable()
export class RedisService implements OnModuleInit {
  private readonly logger = new Logger(RedisService.name);
  private client!: Redis;
  private isOutageLogged = false;
  private lastPresenceWarnAt = 0;
  /** What should have left the cache while Redis was away; removed as soon as it is back. */
  private readonly missedKeys = new Set<string>();
  private readonly missedPatterns = new Set<string>();

  private get connected(): boolean {
    return this.client?.status === 'ready';
  }

  private warnPresenceOnce(message: string): void {
    const now = Date.now();
    if (now - this.lastPresenceWarnAt >= 60_000) {
      this.lastPresenceWarnAt = now;
      this.logger.warn(message);
    }
  }

  async onModuleInit() {
    const redisUrl = process.env.REDIS_URL;
    this.logger.log(`REDIS_URL configured: ${!!redisUrl}`);

    const options: RedisOptions = {
      retryStrategy: reconnectDelay,
      // During an outage a command fails at once and the caller goes to the database.
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      lazyConnect: true,
    };
    this.client = redisUrl
      ? new Redis(redisUrl, options)
      : new Redis({
          host: process.env.REDIS_HOST || 'localhost',
          port: parseInt(process.env.REDIS_PORT || '6379', 10),
          password: process.env.REDIS_PASSWORD || undefined,
          ...options,
        });

    this.client.on('error', (err) => this.logOutageOnce(err.message));
    this.client.on('ready', () => {
      this.isOutageLogged = false;
      this.logger.log('Redis connected');
      void this.removeMissed();
    });

    // A failed first try is logged by the listener above and goes on in the background.
    await this.client.connect().catch(() => undefined);
  }

  private logOutageOnce(reason: string): void {
    if (this.isOutageLogged) return;
    this.isOutageLogged = true;
    this.logger.error(`Redis unavailable, caching is off until it is back: ${reason}`);
  }

  private async removeMissed(): Promise<void> {
    const keys = [...this.missedKeys];
    const patterns = [...this.missedPatterns];
    this.missedKeys.clear();
    this.missedPatterns.clear();
    await Promise.all([...keys.map((key) => this.del(key)), ...patterns.map((pattern) => this.delPattern(pattern))]);
  }

  async close(): Promise<void> {
    if (!this.client) return;
    if (this.connected) {
      await this.client.quit().catch(() => undefined);
    } else {
      this.client.disconnect();
    }
  }

  getClient(): Redis {
    return this.client;
  }

  // Cache operations
  async get<T>(key: string): Promise<T | null> {
    if (!this.connected) return null;
    try {
      const data = await this.client.get(key);
      return data ? JSON.parse(data) : null;
    } catch { return null; }
  }

  async set(key: string, value: any, ttlSeconds?: number): Promise<void> {
    if (!this.connected) return;
    try {
      const serialized = JSON.stringify(value);
      if (ttlSeconds) {
        await this.client.setex(key, ttlSeconds, serialized);
      } else {
        await this.client.set(key, serialized);
      }
    } catch {}
  }

  async del(key: string): Promise<void> {
    try {
      await this.client.del(key);
    } catch {
      this.rememberMissedKey(key);
    }
  }

  private rememberMissedKey(key: string): void {
    this.missedKeys.delete(key);
    this.missedKeys.add(key);
    if (this.missedKeys.size <= MAX_MISSED_KEYS) return;
    const [oldest] = this.missedKeys;
    this.missedKeys.delete(oldest);
  }

  async delPattern(pattern: string): Promise<void> {
    try {
      let cursor = '0';
      do {
        const [nextCursor, keys] = await this.client.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
        cursor = nextCursor;
        if (keys.length > 0) {
          await this.client.del(...keys);
        }
      } while (cursor !== '0');
    } catch {
      this.missedPatterns.add(pattern);
    }
  }

  async exists(key: string): Promise<boolean> {
    if (!this.connected) return false;
    try {
      const result = await this.client.exists(key);
      return result === 1;
    } catch { return false; }
  }

  /**
   * Checks whether a single user is currently online in Redis.
   * Never throws: logs once at warn and returns false when Redis is unavailable.
   */
  async isUserOnline(userId: string): Promise<boolean> {
    if (!userId) return false;
    if (!this.connected || !this.client) {
      this.warnPresenceOnce('Redis unavailable for presence check — defaulting isOnline to false');
      return false;
    }
    try {
      const result = await this.client.exists(userOnlineKey(userId));
      return result === 1;
    } catch (err) {
      this.warnPresenceOnce(`Presence check failed — defaulting isOnline to false: ${(err as Error).message}`);
      return false;
    }
  }

  /**
   * Checks online presence for many userIds in ONE Redis pipeline round trip.
   * Never throws: logs once at warn and returns an empty Set when Redis is unavailable.
   */
  async getOnlineUserIds(userIds: string[]): Promise<Set<string>> {
    const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
    if (uniqueIds.length === 0) return new Set();
    if (!this.connected || !this.client) {
      this.warnPresenceOnce('Redis unavailable for batch presence check — defaulting isOnline to false');
      return new Set();
    }
    try {
      const pipeline = this.client.pipeline();
      for (const id of uniqueIds) {
        pipeline.exists(userOnlineKey(id));
      }
      const results = await pipeline.exec();
      const online = new Set<string>();
      if (Array.isArray(results)) {
        results.forEach(([err, val], idx) => {
          if (!err && val === 1) {
            online.add(uniqueIds[idx]);
          }
        });
      }
      return online;
    } catch (err) {
      this.warnPresenceOnce(`Batch presence check failed — defaulting isOnline to false: ${(err as Error).message}`);
      return new Set();
    }
  }

  async expire(key: string, seconds: number): Promise<void> {
    if (!this.connected) return;
    try { await this.client.expire(key, seconds); } catch {}
  }

  // Atomic increment — useful for rate limiting
  async incr(key: string, ttlSeconds?: number): Promise<number> {
    if (!this.connected) return 0;
    try {
      const val = await this.client.incr(key);
      // Set TTL only on first increment (when val === 1)
      if (ttlSeconds && val === 1) {
        await this.client.expire(key, ttlSeconds);
      }
      return val;
    } catch { return 0; }
  }

  // Atomic decrement — releases a reserved rate-limit slot on rollback or over-cap
  async decr(key: string): Promise<number> {
    if (!this.connected) return 0;
    try {
      const val = await this.client.decr(key);
      if (val <= 0) {
        await this.client.del(key);
        return 0;
      }
      return val;
    } catch { return 0; }
  }

  // Set a key only if it does not exist (with TTL) — useful for cooldowns
  async setNX(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    if (!this.connected) return false;
    try {
      const result = await this.client.set(key, value, 'EX', ttlSeconds, 'NX');
      return result === 'OK';
    } catch { return false; }
  }

  // Tri-state setNX for rate limiting / cooldowns:
  // - 'acquired': key was absent and successfully set
  // - 'exists': key already exists (cooldown active)
  // - 'unavailable': Redis is disconnected or threw an error
  async trySetNX(key: string, value: string, ttlSeconds: number): Promise<'acquired' | 'exists' | 'unavailable'> {
    if (!this.connected) return 'unavailable';
    try {
      const result = await this.client.set(key, value, 'EX', ttlSeconds, 'NX');
      return result === 'OK' ? 'acquired' : 'exists';
    } catch {
      return 'unavailable';
    }
  }

  // Get remaining TTL of a key in seconds
  async getTTL(key: string): Promise<number> {
    if (!this.connected) return -2;
    try {
      return await this.client.ttl(key);
    } catch { return -2; }
  }

  isReady(): boolean {
    return this.connected;
  }
}
