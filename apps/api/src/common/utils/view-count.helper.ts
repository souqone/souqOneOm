import { RedisService } from '../../redis/redis.service';
import { viewerIdOf, VisibilityViewer } from '../public-visibility';

const VIEW_COOLDOWN_SECONDS = 3600; // 1 hour

/**
 * Rate-limited view counter.
 * Prevents the same IP from inflating viewCount within the cooldown window.
 * Returns true if the view was counted, false if it was a duplicate.
 *
 * L-1: uses atomic SET NX — no race window between the old GET + SET pattern.
 */
export async function incrementViewCount(
  redis: RedisService,
  entityType: string,
  entityId: string,
  ip?: string,
): Promise<boolean> {
  if (!ip) return true; // No IP = count it (fallback)

  const key = `view:${entityType}:${entityId}:${ip}`;
  // setNX returns true only if key was absent — atomic, no race condition
  return redis.setNX(key, '1', VIEW_COOLDOWN_SECONDS);
}

/** Whether a visit to a listing is counted: not the owner's own, and once an hour per address. */
export async function countsAsView(
  redis: RedisService | undefined,
  entityType: string,
  entityId: string,
  visit: { ownerId: string; viewer?: VisibilityViewer | string | null; ip?: string },
): Promise<boolean> {
  if (viewerIdOf(visit.viewer) === visit.ownerId) return false;
  return !redis || incrementViewCount(redis, entityType, entityId, visit.ip);
}
