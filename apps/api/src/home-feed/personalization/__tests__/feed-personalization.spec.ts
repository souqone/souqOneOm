import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../redis/redis.service';
import { FakeRedisClient, fakeRedisService } from '../../events/__tests__/fake-redis';
import { FeedDeviceMergeService } from '../feed-device-merge.service';
import { FeedPersonalizationController } from '../feed-personalization.controller';
import { FeedPersonalizationService } from '../feed-personalization.service';

const DEVICE = '3f1c2b9a-5d4e-4f6a-9b8c-7d6e5f4a3b2c';

describe('FeedPersonalizationController', () => {
  const prisma = {
    feedPersonalizationSetting: { findUnique: jest.fn(async () => null) },
  } as unknown as PrismaService;
  const controller = new FeedPersonalizationController(
    new FeedPersonalizationService(prisma, fakeRedisService() as unknown as RedisService),
  );

  it('is on by default for a guest device', async () => {
    await expect(controller.get(DEVICE)).resolves.toEqual({ enabled: true, updatedAt: null });
  });

  it('needs an account or a valid device id', async () => {
    await expect(Promise.resolve().then(() => controller.get(undefined))).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(Promise.resolve().then(() => controller.get('not-a-uuid'))).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

describe('FeedDeviceMergeService', () => {
  function setup(findMany = jest.fn(async () => [])) {
    const client = new FakeRedisClient();
    const prisma = {
      feedDeviceLink: { findMany },
      feedPersonalizationSetting: { findMany: jest.fn(async () => []) },
      $transaction: jest.fn(async () => undefined),
    } as unknown as PrismaService;
    const merge = new FeedDeviceMergeService(
      prisma,
      fakeRedisService(client) as unknown as RedisService,
    );
    return { merge, client, findMany, prisma };
  }

  it('does nothing without both a token and a device id', async () => {
    const { merge, findMany } = setup();
    expect(await merge.mergeIfNeeded(null, DEVICE)).toBe('skipped');
    expect(await merge.mergeIfNeeded('u1', null)).toBe('skipped');
    expect(findMany).not.toHaveBeenCalled();
  });

  it('merges once, then answers from the Redis mark without touching the database', async () => {
    const { merge, findMany } = setup();
    expect(await merge.mergeIfNeeded('u1', DEVICE)).toBe('merged');
    expect(await merge.mergeIfNeeded('u1', DEVICE)).toBe('already');
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('never fails the request when the database does', async () => {
    const { merge } = setup(jest.fn(async () => Promise.reject(new Error('db down'))));
    expect(await merge.mergeIfNeeded('u1', DEVICE)).toBe('skipped');
  });
});
