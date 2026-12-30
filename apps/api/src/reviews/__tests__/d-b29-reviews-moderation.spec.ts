import { NotFoundException } from '@nestjs/common';
import { ReviewsService } from '../reviews.service';

describe('ReviewsService — D-B29 hiddenByModeration filtering', () => {
  let service: ReviewsService;
  let prisma: {
    $transaction: jest.Mock;
    review: {
      findMany: jest.Mock;
      count: jest.Mock;
      groupBy: jest.Mock;
      findUnique: jest.Mock;
      aggregate: jest.Mock;
      create: jest.Mock;
    };
    user: {
      findUnique: jest.Mock;
      update: jest.Mock;
    };
    conversation: {
      findFirst: jest.Mock;
    };
  };
  let notifications: { create: jest.Mock };

  beforeEach(() => {
    prisma = {
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
      review: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        groupBy: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        aggregate: jest.fn().mockResolvedValue({ _avg: { rating: 4.5 }, _count: 2 }),
        create: jest.fn().mockResolvedValue({ id: 'rev-1', rating: 5 }),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({ id: 'u-reviewee', averageRating: 4.5, reviewCount: 2 }),
        update: jest.fn().mockResolvedValue({}),
      },
      conversation: {
        findFirst: jest.fn().mockResolvedValue({ id: 'conv-1' }),
      },
    };
    notifications = { create: jest.fn().mockResolvedValue({}) };
    service = new ReviewsService(prisma as never, notifications as never);
  });

  it('findAll filters out hiddenByModeration: true reviews', async () => {
    await service.findAll({ userId: 'u-reviewee', page: 1, limit: 20 });

    expect(prisma.review.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          revieweeId: 'u-reviewee',
          hiddenByModeration: false,
        }),
      }),
    );
    expect(prisma.review.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          revieweeId: 'u-reviewee',
          hiddenByModeration: false,
        }),
      }),
    );
  });

  it('findAll sends the average, the count and the spread of the listed reviews', async () => {
    prisma.review.groupBy.mockResolvedValue([
      { rating: 5, _count: 1 },
      { rating: 4, _count: 2 },
    ]);

    const result = await service.findAll({ userId: 'u-reviewee', page: 1, limit: 2 });

    expect(result.meta).toEqual({ total: 3, page: 1, limit: 2, totalPages: 2 });
    expect(result.summary).toEqual({
      averageRating: 4.3,
      reviewCount: 3,
      distribution: { 1: 0, 2: 0, 3: 0, 4: 2, 5: 1 },
    });
  });

  it('getSummary excludes hiddenByModeration: true reviews from distribution', async () => {
    await service.getSummary('u-reviewee');

    expect(prisma.review.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { revieweeId: 'u-reviewee', hiddenByModeration: false },
      }),
    );
  });

  it('reply throws NotFoundException when review is hiddenByModeration: true', async () => {
    prisma.review.findUnique.mockResolvedValue({
      id: 'rev-hidden',
      revieweeId: 'u-reviewee',
      hiddenByModeration: true,
      reply: null,
    });

    await expect(
      service.reply('rev-hidden', { body: 'Thank you' }, 'u-reviewee'),
    ).rejects.toThrow(NotFoundException);
  });

  it('create recalculates user rating excluding hiddenByModeration: true reviews', async () => {
    await service.create(
      { rating: 5, comment: 'Great', entityType: 'USER', entityId: 'u-reviewee' } as never,
      'u-reviewer',
    );

    expect(prisma.review.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { revieweeId: 'u-reviewee', hiddenByModeration: false },
      }),
    );
  });
});
