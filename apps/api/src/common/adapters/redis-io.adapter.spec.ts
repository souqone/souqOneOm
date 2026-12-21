import { Logger } from '@nestjs/common';
import { RedisIoAdapter } from './redis-io.adapter';

const createdClients: Array<{
  on: jest.Mock;
  connect: jest.Mock;
  quit: jest.Mock;
  duplicate: jest.Mock;
}> = [];

const mockClient = () => {
  const client = {
    on: jest.fn().mockReturnThis(),
    connect: jest.fn().mockResolvedValue(undefined),
    quit: jest.fn().mockResolvedValue('OK'),
    duplicate: jest.fn(),
  };
  client.duplicate = jest.fn(() => mockClient());
  createdClients.push(client);
  return client;
};

let lastCreateClientOptions: any;

jest.mock('redis', () => ({
  createClient: jest.fn((options: any) => {
    lastCreateClientOptions = options;
    return mockClient();
  }),
}));

jest.mock('@socket.io/redis-adapter', () => ({
  createAdapter: jest.fn(() => jest.fn()),
}));

describe('RedisIoAdapter', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    createdClients.length = 0;
    lastCreateClientOptions = undefined;
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  it('initializes without throwing', async () => {
    const adapter = new RedisIoAdapter({} as never);
    await expect(adapter.connectToRedis()).resolves.not.toThrow();
  });

  it('configures a socket.reconnectStrategy on the redis client (REDIS_URL path)', async () => {
    const prevUrl = process.env.REDIS_URL;
    process.env.REDIS_URL = 'redis://localhost:6379';

    const adapter = new RedisIoAdapter({} as never);
    await adapter.connectToRedis();

    expect(lastCreateClientOptions?.socket?.reconnectStrategy).toBeInstanceOf(Function);

    process.env.REDIS_URL = prevUrl;
  });

  it('configures a socket.reconnectStrategy on the redis client (host/port fallback path)', async () => {
    const prevUrl = process.env.REDIS_URL;
    delete process.env.REDIS_URL;

    const adapter = new RedisIoAdapter({} as never);
    await adapter.connectToRedis();

    expect(lastCreateClientOptions?.socket?.reconnectStrategy).toBeInstanceOf(Function);

    process.env.REDIS_URL = prevUrl;
  });

  it('reconnectStrategy backs off and eventually gives up', async () => {
    process.env.REDIS_URL = 'redis://localhost:6379';

    const adapter = new RedisIoAdapter({} as never);
    await adapter.connectToRedis();

    const strategy = lastCreateClientOptions.socket.reconnectStrategy;
    expect(strategy(1)).toBe(100);
    expect(strategy(20)).toBe(2000); // grows with retries, capped at 3000ms
    expect(strategy(21)).toBeInstanceOf(Error); // gives up past the ceiling
  });

  it('quits both pub and sub clients on dispose()', async () => {
    const adapter = new RedisIoAdapter();
    await adapter.connectToRedis();

    expect(createdClients).toHaveLength(2);
    const [pubClient, subClient] = createdClients;

    await adapter.dispose();
    expect(pubClient.quit).toHaveBeenCalledTimes(1);
    expect(subClient.quit).toHaveBeenCalledTimes(1);

    // Calling dispose again is a no-op
    await adapter.dispose();
    expect(pubClient.quit).toHaveBeenCalledTimes(1);
    expect(subClient.quit).toHaveBeenCalledTimes(1);
  });
});
