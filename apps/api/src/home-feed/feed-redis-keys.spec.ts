import { deleteFeedRedisKeys } from './feed-personal-data';
import type { RedisService } from '../redis/redis.service';

describe('deleteFeedRedisKeys', () => {
  const redis = () => ({ delPattern: jest.fn().mockResolvedValue(undefined) });

  it('deletes every home feed key that names the account', async () => {
    const r = redis();
    await expect(
      deleteFeedRedisKeys(r as unknown as RedisService, 'cmabc123def456ghi789'),
    ).resolves.toBe(true);
    expect(r.delPattern).toHaveBeenCalledWith('home:*cmabc123def456ghi789*');
  });

  it.each(['', 'short', 'a*b-cdefgh', 'abc?defghij', 'abc[def]ghij', 'x'.repeat(65)])(
    'refuses an id that could widen the pattern: %p',
    async (id) => {
      const r = redis();
      await expect(deleteFeedRedisKeys(r as unknown as RedisService, id)).resolves.toBe(false);
      expect(r.delPattern).not.toHaveBeenCalled();
    },
  );
});
