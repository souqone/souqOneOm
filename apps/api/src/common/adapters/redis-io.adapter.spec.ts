const mockPubClient = {
  on: jest.fn(),
  connect: jest.fn().mockResolvedValue(undefined),
  quit: jest.fn().mockResolvedValue('OK'),
  duplicate: jest.fn(),
};

const mockSubClient = {
  on: jest.fn(),
  connect: jest.fn().mockResolvedValue(undefined),
  quit: jest.fn().mockResolvedValue('OK'),
};

mockPubClient.duplicate.mockReturnValue(mockSubClient);

jest.mock('redis', () => ({
  createClient: jest.fn(() => mockPubClient),
}));

jest.mock('@socket.io/redis-adapter', () => ({
  createAdapter: jest.fn(() => jest.fn()),
}));

import { RedisIoAdapter } from './redis-io.adapter';

describe('RedisIoAdapter', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPubClient.duplicate.mockReturnValue(mockSubClient);
    mockPubClient.connect.mockResolvedValue(undefined);
    mockSubClient.connect.mockResolvedValue(undefined);
    mockPubClient.quit.mockResolvedValue('OK');
    mockSubClient.quit.mockResolvedValue('OK');
  });

  it('quits both pub and sub clients on dispose()', async () => {
    const adapter = new RedisIoAdapter();
    await adapter.connectToRedis();

    await adapter.dispose();

    expect(mockPubClient.quit).toHaveBeenCalledTimes(1);
    expect(mockSubClient.quit).toHaveBeenCalledTimes(1);

    // Calling dispose again is a no-op
    await adapter.dispose();
    expect(mockPubClient.quit).toHaveBeenCalledTimes(1);
    expect(mockSubClient.quit).toHaveBeenCalledTimes(1);
  });
});
