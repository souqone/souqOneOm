/**
 * The few ioredis calls the home events code uses, in memory, so its specs
 * run in CI without a Redis server. TTLs are recorded, not enforced.
 */
export class FakeRedisClient {
  strings = new Map<string, string>();
  hashes = new Map<string, Map<string, number>>();
  ttls = new Map<string, number>();

  set(key: string, value: string, _ex?: string, ttl?: number, nx?: string): 'OK' | null {
    if (nx === 'NX' && (this.strings.has(key) || this.hashes.has(key))) return null;
    this.strings.set(key, value);
    if (ttl !== undefined) this.ttls.set(key, ttl);
    return 'OK';
  }

  hincrby(key: string, field: string, by: number): number {
    const h = this.hashes.get(key) ?? new Map<string, number>();
    const next = (h.get(field) ?? 0) + by;
    h.set(field, next);
    this.hashes.set(key, h);
    return next;
  }

  hgetall(key: string): Record<string, string> {
    const h = this.hashes.get(key);
    const out: Record<string, string> = {};
    if (h) for (const [f, v] of h) out[f] = String(v);
    return out;
  }

  exists(key: string): number {
    return this.strings.has(key) || this.hashes.has(key) ? 1 : 0;
  }

  rename(from: string, to: string): 'OK' {
    const h = this.hashes.get(from);
    if (!h) throw new Error('ERR no such key');
    this.hashes.delete(from);
    this.hashes.set(to, h);
    return 'OK';
  }

  del(key: string): number {
    const had = this.exists(key);
    this.strings.delete(key);
    this.hashes.delete(key);
    return had;
  }

  pipeline(): FakePipeline {
    return new FakePipeline(this);
  }
}

type Call = () => unknown;

export class FakePipeline {
  private readonly calls: Call[] = [];
  constructor(private readonly client: FakeRedisClient) {}

  set(...args: Parameters<FakeRedisClient['set']>): this {
    this.calls.push(() => this.client.set(...args));
    return this;
  }
  hincrby(...args: Parameters<FakeRedisClient['hincrby']>): this {
    this.calls.push(() => this.client.hincrby(...args));
    return this;
  }
  del(key: string): this {
    this.calls.push(() => this.client.del(key));
    return this;
  }
  async exec(): Promise<Array<[Error | null, unknown]>> {
    return this.calls.map((c) => [null, c()]);
  }
}

/** A RedisService stand-in over the fake client. */
export function fakeRedisService(client = new FakeRedisClient(), ready = true) {
  return {
    client,
    isReady: () => ready,
    getClient: () => client,
    async trySetNX(
      key: string,
      value: string,
      ttl: number,
    ): Promise<'acquired' | 'exists' | 'unavailable'> {
      if (!ready) return 'unavailable';
      return client.set(key, value, 'EX', ttl, 'NX') === 'OK' ? 'acquired' : 'exists';
    },
    async del(key: string): Promise<void> {
      client.del(key);
    },
  };
}
