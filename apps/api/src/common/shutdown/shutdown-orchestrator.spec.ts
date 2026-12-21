import {
  ClosableQueue,
  ShutdownOrchestrator,
  ShutdownPrisma,
  ShutdownRedis,
} from './shutdown-orchestrator.service';
import { SEARCH_SYNC_QUEUE } from '../../search/search.constants';

describe('ShutdownOrchestrator', () => {
  it('closes all Bull queues (awaited), then Redis, then disconnects Prisma', async () => {
    const order: string[] = [];

    const makeQueue = (name: string): ClosableQueue => ({
      close: jest.fn(async () => {
        order.push(`queue:${name}:start`);
        await Promise.resolve();
        order.push(`queue:${name}:end`);
      }),
    });

    const redis: ShutdownRedis = {
      close: jest.fn(async () => {
        order.push('redis:close');
      }),
    };

    const prisma: ShutdownPrisma = {
      $disconnect: jest.fn(async () => {
        order.push('prisma:disconnect');
      }),
    };

    const orchestrator = new ShutdownOrchestrator(
      makeQueue(SEARCH_SYNC_QUEUE),
      makeQueue('feed-projection'),
      makeQueue('payment-webhook'),
      makeQueue('payment-dlq'),
      redis,
      prisma,
    );

    await orchestrator.onApplicationShutdown('SIGTERM');

    expect(order).toEqual([
      `queue:${SEARCH_SYNC_QUEUE}:start`,
      `queue:${SEARCH_SYNC_QUEUE}:end`,
      'queue:feed-projection:start',
      'queue:feed-projection:end',
      'queue:payment-webhook:start',
      'queue:payment-webhook:end',
      'queue:payment-dlq:start',
      'queue:payment-dlq:end',
      'redis:close',
      'prisma:disconnect',
    ]);
  });

  it('continues closing remaining queues, Redis, and Prisma when a queue close rejects', async () => {
    const order: string[] = [];

    const makeQueue = (name: string, shouldFail = false): ClosableQueue => ({
      close: jest.fn(async () => {
        order.push(`queue:${name}`);
        if (shouldFail) {
          throw new Error(`${name} boom`);
        }
      }),
    });

    const redis: ShutdownRedis = {
      close: jest.fn(async () => {
        order.push('redis:close');
      }),
    };

    const prisma: ShutdownPrisma = {
      $disconnect: jest.fn(async () => {
        order.push('prisma:disconnect');
      }),
    };

    const orchestrator = new ShutdownOrchestrator(
      makeQueue(SEARCH_SYNC_QUEUE, true),
      makeQueue('feed-projection'),
      makeQueue('payment-webhook'),
      makeQueue('payment-dlq'),
      redis,
      prisma,
    );

    await expect(orchestrator.onApplicationShutdown('SIGTERM')).resolves.toBeUndefined();

    expect(order).toEqual([
      `queue:${SEARCH_SYNC_QUEUE}`,
      'queue:feed-projection',
      'queue:payment-webhook',
      'queue:payment-dlq',
      'redis:close',
      'prisma:disconnect',
    ]);
  });
});
