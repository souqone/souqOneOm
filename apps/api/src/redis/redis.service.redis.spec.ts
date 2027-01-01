import Redis from 'ioredis';
import { ServiceGate } from '../../test/helpers/service-gate';
import { requireRedisTestUrl } from '../test-support/real-services';
import { MAX_MISSED_KEYS, RedisService } from './redis.service';

/** Runs with npm run test:db against the real Redis in REDIS_TEST_URL, behind a gate that can be closed. */
const url = requireRedisTestUrl('redis.service.redis.spec.ts');

/** Longer than the 3 seconds after which the connection used to be given up. */
const LONG_OUTAGE_MS = 3500;

describe('RedisService through an outage of a real Redis', () => {
  const gate = new ServiceGate(new URL(url));
  const usualUrl = process.env.REDIS_URL;
  let service: RedisService;
  /** Not behind the gate: what Redis itself holds. */
  let direct: Redis;

  beforeEach(async () => {
    await gate.open();
    process.env.REDIS_URL = gate.url;
    service = new RedisService();
    direct = new Redis(url);
    await direct.flushdb();
  });

  afterEach(async () => {
    process.env.REDIS_URL = usualUrl;
    await service.close();
    await direct.quit();
    await gate.close();
  });

  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  async function untilReady(): Promise<void> {
    const deadline = Date.now() + 5000;
    while (!service.isReady()) {
      if (Date.now() > deadline) throw new Error('Redis did not come back');
      await pause(20);
    }
  }

  it('works again after a long outage, and answers at once during it', async () => {
    await service.onModuleInit();
    await service.set('kept', 1);

    await gate.close();
    await pause(LONG_OUTAGE_MS);
    const askedAt = Date.now();
    await expect(service.get('kept')).resolves.toBeNull();
    expect(Date.now() - askedAt).toBeLessThan(100);

    await gate.open();
    await untilReady();
    await expect(service.get('kept')).resolves.toBe(1);
  });

  it('connects later when Redis is down at boot', async () => {
    await gate.close();
    await service.onModuleInit();
    expect(service.isReady()).toBe(false);

    await gate.open();
    await untilReady();
    await expect(service.setNX('cooldown', '1', 60)).resolves.toBe(true);
  });

  it('drops what was invalidated during the outage as soon as it is back', async () => {
    await service.onModuleInit();
    await direct.mset('car:1', '"old"', 'cars:list:a', '"old"', 'cars:list:b', '"old"', 'other', '"kept"');

    await gate.close();
    await pause(50);
    await service.del('car:1');
    await service.delPattern('cars:list:*');
    await gate.open();
    await untilReady();
    await pause(100);

    await expect(direct.keys('*')).resolves.toEqual(['other']);
  });

  it('remembers a limited number of keys, the latest ones', async () => {
    await service.onModuleInit();
    await direct.mset('car:oldest', '"old"', 'car:again', '"old"', 'car:latest', '"old"');

    await gate.close();
    await pause(50);
    await service.del('car:again');
    await service.del('car:oldest');
    for (let i = 0; i < MAX_MISSED_KEYS - 2; i++) await service.del(`car:${i}`);
    await service.del('car:again');
    await service.del('car:latest');
    await gate.open();
    await untilReady();
    await pause(300);

    await expect(direct.keys('*')).resolves.toEqual(['car:oldest']);
  });
});
