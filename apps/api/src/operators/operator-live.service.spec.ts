import { Logger } from '@nestjs/common';
import { createMockPrisma, createTypedMock } from '../../test/helpers/mock-factory';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { OperatorLiveService } from './operator-live.service';

interface Owner {
  id: string;
  averageRating: number | null;
  reviewCount: number;
}

function setup(online: string[], findMany: () => Promise<Owner[]>) {
  const getOnlineUserIds = jest.fn(async () => new Set(online));
  const owners = jest.fn(findMany);
  const service = new OperatorLiveService(
    createMockPrisma<PrismaService>({ user: { findMany: owners } }),
    createTypedMock<RedisService>({ getOnlineUserIds }),
  );
  return { service, getOnlineUserIds, owners };
}

describe('OperatorLiveService', () => {
  afterEach(() => jest.restoreAllMocks());

  it('gives each owner presence and rating', async () => {
    const { service } = setup(['a'], async () => [
      { id: 'a', averageRating: 4.8, reviewCount: 12 },
      { id: 'b', averageRating: null, reviewCount: 0 },
    ]);
    expect([...(await service.read(['a', 'b']))]).toEqual([
      ['a', { isOnline: true, averageRating: 4.8, reviewCount: 12 }],
      ['b', { isOnline: false, averageRating: null, reviewCount: 0 }],
    ]);
  });

  it('asks once for an owner named twice, and not at all for nobody', async () => {
    const { service, getOnlineUserIds, owners } = setup([], async () => []);
    await service.read([]);
    expect(getOnlineUserIds).not.toHaveBeenCalled();
    expect(owners).not.toHaveBeenCalled();
    await service.read(['a', 'b', 'a']);
    expect(getOnlineUserIds).toHaveBeenCalledWith(['a', 'b']);
    expect(owners).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['a', 'b'] } } }));
  });

  it('keeps presence when the ratings cannot be read, and logs it', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service } = setup(['a'], async () => {
      throw new Error('database down');
    });
    expect((await service.read(['a'])).get('a')).toEqual({ isOnline: true, averageRating: null, reviewCount: 0 });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('database down'));
  });
});
