import { Logger } from '@nestjs/common';
import { RedisService } from './redis.service';
import { userOnlineKey } from './presence.helper';

const mockPipeline = {
  exists: jest.fn().mockReturnThis(),
  exec: jest.fn(),
};
const mockClient = {
  status: 'ready',
  on: jest.fn(),
  connect: jest.fn(),
  quit: jest.fn(),
  exists: jest.fn(),
  pipeline: jest.fn(() => mockPipeline),
};

jest.mock('ioredis', () => jest.fn(() => mockClient));

describe('RedisService Presence Helpers', () => {
  let service: RedisService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPipeline.exists.mockReturnThis();
    mockClient.connect.mockResolvedValue(undefined);
    mockClient.pipeline.mockImplementation(() => mockPipeline);
    service = new RedisService();
    await service.onModuleInit();
  });

  it('userOnlineKey builds canonical user:online:{id} key', () => {
    expect(userOnlineKey('u-42')).toBe('user:online:u-42');
  });

  it('getOnlineUserIds checks N distinct userIds in ONE pipeline call and returns online Set', async () => {
    mockPipeline.exec.mockResolvedValue([
      [null, 1],
      [null, 0],
    ]);

    const result = await service.getOnlineUserIds(['u-1', 'u-2', 'u-1']);

    expect(mockClient.pipeline).toHaveBeenCalledTimes(1);
    expect(mockPipeline.exists).toHaveBeenCalledTimes(2);
    expect(mockPipeline.exists).toHaveBeenCalledWith('user:online:u-1');
    expect(mockPipeline.exists).toHaveBeenCalledWith('user:online:u-2');
    expect(mockPipeline.exec).toHaveBeenCalledTimes(1);
    expect(result).toEqual(new Set(['u-1']));
  });

  it('getOnlineUserIds returns empty Set and never throws on Redis error or disconnect', async () => {
    mockPipeline.exec.mockRejectedValueOnce(new Error('Redis ECONNREFUSED'));
    await expect(service.getOnlineUserIds(['u-1'])).resolves.toEqual(new Set());

    const disconnected = new RedisService();
    await expect(disconnected.getOnlineUserIds(['u-1'])).resolves.toEqual(new Set());
  });

  it('isUserOnline returns true/false and falls back to false on Redis error or disconnect', async () => {
    mockClient.exists.mockResolvedValueOnce(1);
    await expect(service.isUserOnline('u-1')).resolves.toBe(true);
    expect(mockClient.exists).toHaveBeenCalledWith('user:online:u-1');

    mockClient.exists.mockRejectedValueOnce(new Error('Redis timeout'));
    await expect(service.isUserOnline('u-1')).resolves.toBe(false);

    const disconnected = new RedisService();
    await expect(disconnected.isUserOnline('u-1')).resolves.toBe(false);
  });

  it('rate-limits presence warn logs to at most once per 60 seconds across repeated failures', async () => {
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const nowSpy = jest.spyOn(Date, 'now');
    nowSpy.mockReturnValue(100_000);
    const disconnected = new RedisService();

    await disconnected.isUserOnline('u-1');
    await disconnected.isUserOnline('u-2');
    await disconnected.getOnlineUserIds(['u-1', 'u-2']);
    expect(warnSpy).toHaveBeenCalledTimes(1);

    nowSpy.mockReturnValue(159_999);
    await disconnected.isUserOnline('u-3');
    expect(warnSpy).toHaveBeenCalledTimes(1);

    nowSpy.mockReturnValue(160_000);
    await disconnected.isUserOnline('u-3');
    expect(warnSpy).toHaveBeenCalledTimes(2);

    nowSpy.mockRestore();
    warnSpy.mockRestore();
  });
});
