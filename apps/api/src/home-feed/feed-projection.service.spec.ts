import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bull';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { FeedProjectionService } from './feed-projection.service';
import { FeedProjectionWorker } from './feed-projection.worker';
import { HomeFeedModule } from './home-feed.module';
import { FeedScoreService } from './feed-score.service';
import { FeedSellerStatsService } from './feed-seller-stats.service';
import { FeedDriftCheckService } from './feed-drift-check.service';
import { FeedRetentionService } from './feed-retention.service';
import { FEED_ENTITY_CONFIG, FEED_PROJECTION_QUEUE } from './home-feed.constants';

const CREATED = new Date('2026-12-12T00:00:00Z');
const NOW = new Date('2026-12-12T00:00:00Z');

function carRow(over: Record<string, unknown> = {}) {
  return {
    id: 'l1',
    title: 'Camry',
    status: 'ACTIVE',
    hiddenByOwnerStatus: false,
    hiddenByModeration: false,
    createdAt: CREATED,
    sellerId: 'u1',
    seller: { id: 'u1', avatarUrl: null },
    governorateId: 3,
    wilayaId: 31,
    latitude: 23.5,
    longitude: 58.4,
    images: [{ url: 'https://img/1.jpg' }],
    _count: { images: 6 },
    make: 'Toyota',
    model: 'Camry',
    year: 2020,
    mileage: 1,
    transmission: 'AUTOMATIC',
    fuelType: 'PETROL',
    condition: 'USED',
    price: new Prisma.Decimal('5000'),
    description: 'x'.repeat(80),
    contactPhone: '+96890000000',
    ...over,
  };
}

function setup(
  opts: {
    row?: Record<string, unknown> | null;
    ownerStatus?: string | null;
    existing?: Record<string, unknown> | null;
  } = {},
) {
  const row = opts.row === undefined ? carRow() : opts.row;
  const prisma = {
    listing: { findUnique: jest.fn().mockResolvedValue(row) },
    sparePart: { findUnique: jest.fn().mockResolvedValue(row) },
    operatorListing: { findUnique: jest.fn().mockResolvedValue(row) },
    user: {
      findUnique: jest
        .fn()
        .mockResolvedValue(
          opts.ownerStatus === null ? null : { status: opts.ownerStatus ?? 'ACTIVE' },
        ),
    },
    feedItem: {
      findUnique: jest.fn().mockResolvedValue(opts.existing ?? null),
      upsert: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  return { prisma, service: new FeedProjectionService(prisma as unknown as PrismaService) };
}

describe('FeedProjectionService', () => {
  it('reads the listing with the section list include and upserts a visible row', async () => {
    const { prisma, service } = setup();
    await expect(service.project('LISTING', 'l1', NOW)).resolves.toBe('upserted-visible');

    expect(prisma.listing.findUnique).toHaveBeenCalledWith({
      where: { id: 'l1' },
      include: FEED_ENTITY_CONFIG.LISTING.include,
    });
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'u1' },
      select: { status: true },
    });
    const args = prisma.feedItem.upsert.mock.calls[0][0];
    expect(args.where).toEqual({ entityType_entityId: { entityType: 'LISTING', entityId: 'l1' } });
    expect(args.create).toMatchObject({
      entityType: 'LISTING',
      entityId: 'l1',
      sellerId: 'u1',
      section: 'cars',
      subKey: 'Toyota',
      modelKey: 'Camry',
      governorateId: 3,
      wilayaId: 31,
      latitude: 23.5,
      longitude: 58.4,
      imageCount: 6,
      publishedAt: CREATED,
      qualityScore: 1,
      isVisible: true,
    });
    expect(Number(args.create.price)).toBe(5000);
    // fresh (1) * 0.40 + quality 1 * 0.25 + default trust 0.5 * 0.15 + popularity 0
    expect(args.create.baseScore).toBe(0.725);
    expect(args.create.cardPayload).not.toHaveProperty('description');
    expect(args.create.cardPayload).not.toHaveProperty('contactPhone');
    expect(args.update).toEqual(expect.objectContaining({ isVisible: true, section: 'cars' }));
    expect(args.update).not.toHaveProperty('entityType');
  });

  it('keeps trust, popularity and penalties from the stored row', async () => {
    const { prisma, service } = setup({
      existing: { trustScore: 1, popularityScore: 1, penaltyFlags: ['OPEN_REPORT'] },
    });
    await service.project('LISTING', 'l1', NOW);
    const args = prisma.feedItem.upsert.mock.calls[0][0];
    expect(args.update.baseScore).toBe(0.5);
    expect(args.update).not.toHaveProperty('trustScore');
    expect(args.update).not.toHaveProperty('popularityScore');
    expect(args.update).not.toHaveProperty('penaltyFlags');
  });

  it.each([
    ['sold', { status: 'SOLD' }, 'ACTIVE'],
    ['hidden by owner status', { hiddenByOwnerStatus: true }, 'ACTIVE'],
    ['hidden by moderation', { hiddenByModeration: true }, 'ACTIVE'],
    ['owner suspended', {}, 'SUSPENDED'],
  ])('stores the row as not visible when %s', async (_label, over, ownerStatus) => {
    const { prisma, service } = setup({ row: carRow(over), ownerStatus });
    await expect(service.project('LISTING', 'l1', NOW)).resolves.toBe('upserted-hidden');
    expect(prisma.feedItem.upsert.mock.calls[0][0].create.isVisible).toBe(false);
  });

  it('treats a soft-deleted part as not visible', async () => {
    const { prisma, service } = setup({
      row: {
        ...carRow(),
        sellerId: 'u1',
        seller: { id: 'u1' },
        deletedAt: new Date(),
        partCategory: 'ENGINE',
      },
    });
    await expect(service.project('SPARE_PART', 'p1', NOW)).resolves.toBe('upserted-hidden');
    expect(prisma.sparePart.findUnique).toHaveBeenCalled();
    expect(prisma.feedItem.upsert.mock.calls[0][0].create).toMatchObject({
      section: 'parts',
      isVisible: false,
    });
  });

  it('removes the feed row when the listing no longer exists', async () => {
    const { prisma, service } = setup({ row: null });
    await expect(service.project('LISTING', 'gone', NOW)).resolves.toBe('removed');
    expect(prisma.feedItem.deleteMany).toHaveBeenCalledWith({
      where: { entityType: 'LISTING', entityId: 'gone' },
    });
    expect(prisma.feedItem.upsert).not.toHaveBeenCalled();
  });

  it('removes the feed row when the owner id is missing', async () => {
    const { prisma, service } = setup({
      row: { ...carRow(), userId: null },
      ownerStatus: 'ACTIVE',
    });
    await expect(service.project('OPERATOR_LISTING', 'o1', NOW)).resolves.toBe('removed');
    expect(prisma.feedItem.deleteMany).toHaveBeenCalled();
  });
});

describe('FeedProjectionWorker', () => {
  it('projects known listing types and skips anything else', async () => {
    const projection = { project: jest.fn().mockResolvedValue('upserted-visible') };
    const worker = new FeedProjectionWorker(projection as unknown as FeedProjectionService);
    await worker.handle({
      id: 1,
      data: { entityType: 'CAR_SERVICE', entityId: 's1', action: 'DELETE' },
    } as never);
    expect(projection.project).toHaveBeenCalledWith('CAR_SERVICE', 's1');
    await worker.handle({ id: 2, data: { entityType: 'JOB', entityId: 'j1' } } as never);
    await worker.handle({ id: 3, data: { entityType: 'LISTING', entityId: '' } } as never);
    expect(projection.project).toHaveBeenCalledTimes(1);
  });
});

describe('HomeFeedModule (DI proof)', () => {
  it('boots with the projection service, worker, score jobs and an exported queue', async () => {
    @Global()
    @Module({
      providers: [
        { provide: PrismaService, useValue: {} },
        { provide: RedisService, useValue: {} },
      ],
      exports: [PrismaService, RedisService],
    })
    class FakePrismaModule {}

    const queue = { addBulk: jest.fn() };
    const moduleRef = await Test.createTestingModule({
      imports: [FakePrismaModule, HomeFeedModule],
    })
      .overrideProvider(getQueueToken(FEED_PROJECTION_QUEUE))
      .useValue(queue)
      .compile();

    expect(moduleRef.get(FeedProjectionService)).toBeInstanceOf(FeedProjectionService);
    expect(moduleRef.get(FeedProjectionWorker)).toBeInstanceOf(FeedProjectionWorker);
    expect(moduleRef.get(FeedScoreService)).toBeInstanceOf(FeedScoreService);
    expect(moduleRef.get(FeedSellerStatsService)).toBeInstanceOf(FeedSellerStatsService);
    expect(moduleRef.get(FeedDriftCheckService)).toBeInstanceOf(FeedDriftCheckService);
    expect(moduleRef.get(FeedRetentionService)).toBeInstanceOf(FeedRetentionService);
    expect(moduleRef.get(getQueueToken(FEED_PROJECTION_QUEUE))).toBe(queue);
    await moduleRef.close();
  });
});
