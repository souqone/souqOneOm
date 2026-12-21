import { Test } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bull';
import type { Queue } from 'bull';
import { AppModule } from '../src/app.module';
import { FEED_PROJECTION_QUEUE } from '../src/home-feed/home-feed.constants';
import {
  PAYMENT_DLQ,
  PAYMENT_WEBHOOK_QUEUE,
} from '../src/payments/payment-webhook.processor';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';
import { SEARCH_SYNC_QUEUE } from '../src/search/search.constants';
import { SHUTDOWN_TIMEOUT_MS } from '../src/common/shutdown/shutdown-deadline';

describe('Graceful shutdown (E2E)', () => {
  it('closes Bull queues before Redis before Prisma and stops accepting HTTP connections', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0);

    const address = app.getHttpServer().address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    expect(port).toBeGreaterThan(0);

    const order: string[] = [];

    const queueNames = [
      SEARCH_SYNC_QUEUE,
      FEED_PROJECTION_QUEUE,
      PAYMENT_WEBHOOK_QUEUE,
      PAYMENT_DLQ,
    ];
    for (const name of queueNames) {
      const instances = app.get<Queue[]>(getQueueToken(name), { each: true });
      expect(instances).toHaveLength(1);
      const queue = instances[0];
      const origClose = queue.close.bind(queue);
      jest.spyOn(queue, 'close').mockImplementation(async (doNotWaitJobs) => {
        if (!order.includes(`queue:${name}`)) {
          order.push(`queue:${name}`);
        }
        return origClose(doNotWaitJobs);
      });
    }

    const redis = app.get(RedisService);
    const origRedisClose = redis.close.bind(redis);
    jest.spyOn(redis, 'close').mockImplementation(async () => {
      order.push('redis:close');
      return origRedisClose();
    });

    const prisma = app.get(PrismaService);
    const origDisconnect = prisma.$disconnect.bind(prisma);
    jest.spyOn(prisma, '$disconnect').mockImplementation(async () => {
      order.push('prisma:disconnect');
      return origDisconnect();
    });

    const startedAt = Date.now();
    await app.close();
    const elapsedMs = Date.now() - startedAt;

    expect(elapsedMs).toBeLessThan(SHUTDOWN_TIMEOUT_MS);

    const redisIndex = order.indexOf('redis:close');
    const prismaIndex = order.indexOf('prisma:disconnect');
    expect(redisIndex).toBeGreaterThan(-1);
    expect(prismaIndex).toBeGreaterThan(redisIndex);
    for (const name of queueNames) {
      const qIndex = order.indexOf(`queue:${name}`);
      expect(qIndex).toBeGreaterThan(-1);
      expect(qIndex).toBeLessThan(redisIndex);
    }

    await expect(fetch(`http://127.0.0.1:${port}/api/v1/health/live`)).rejects.toThrow();
  });
});
