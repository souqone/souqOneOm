import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { FeedTab } from '../session/feed-session.constants';

/** Most the app shows; above this it writes "+99" (contract section 6). */
export const NEW_COUNT_MAX = 99;
/** The app may not ask about anything older than this. */
export const NEW_COUNT_MAX_AGE_MS = 24 * 3_600_000;
/** P2 / G22: one shared list per section, for 30 seconds. */
export const NEW_COUNT_CACHE_TTL_SECONDS = 30;
/**
 * Rows kept per section: room for 99 plus the viewer's own listings. A
 * viewer with more than this many new listings of their own can see a count
 * that stops short; the app then shows "+99" or a smaller number, never a
 * wrong one in the other direction.
 */
export const NEW_COUNT_WINDOW = 200;
const CACHE_PREFIX = 'home:feed:new';

interface NewRow {
  /** publishedAt in ms. */
  t: number;
  /** sellerId. */
  s: string;
}

interface NewList {
  rows: NewRow[];
  checkedAt: string;
}

export interface NewCountResponse {
  count: number;
  capped: boolean;
  checkedAt: string;
}

/**
 * "New listings since you opened the home" (contract section 6, G22).
 *
 * Each section keeps one list of its newest visible feed rows from the last
 * 24 hours, shared by everyone for 30 seconds, so the poll every minute from
 * every open home costs one query per section per 30 seconds. The count per
 * viewer is worked out from that list: rows newer than `since`, minus the
 * viewer's own listings, at most 99.
 */
@Injectable()
export class FeedNewCountService {
  private readonly logger = new Logger(FeedNewCountService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async count(input: { section: FeedTab; since: string; userId: string | null; now?: Date }): Promise<NewCountResponse> {
    const now = input.now ?? new Date();
    const since = new Date(input.since).getTime();
    if (!Number.isFinite(since) || now.getTime() - since > NEW_COUNT_MAX_AGE_MS) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'since لازم يكون خلال آخر 24 ساعة',
      });
    }
    const list = await this.newest(input.section, now);
    let count = 0;
    for (const row of list.rows) {
      if (row.t <= since) break;
      if (input.userId !== null && row.s === input.userId) continue;
      count++;
      if (count > NEW_COUNT_MAX) break;
    }
    return { count: Math.min(count, NEW_COUNT_MAX), capped: count > NEW_COUNT_MAX, checkedAt: list.checkedAt };
  }

  private async newest(section: FeedTab, now: Date): Promise<NewList> {
    const key = `${CACHE_PREFIX}:${section}`;
    try {
      const hit = await this.redis.get<NewList>(key);
      if (hit && Array.isArray(hit.rows) && typeof hit.checkedAt === 'string') return hit;
    } catch (err) {
      this.logger.warn(`new-count cache read failed: ${(err as Error).message}`);
    }
    const rows = await this.prisma.feedItem.findMany({
      where: {
        isVisible: true,
        ...(section === 'all' ? {} : { section }),
        publishedAt: { gt: new Date(now.getTime() - NEW_COUNT_MAX_AGE_MS) },
      },
      orderBy: [{ publishedAt: 'desc' }, { entityType: 'asc' }, { entityId: 'asc' }],
      take: NEW_COUNT_WINDOW,
      select: { publishedAt: true, sellerId: true },
    });
    const list: NewList = {
      rows: rows.map((r) => ({ t: r.publishedAt.getTime(), s: r.sellerId })),
      checkedAt: now.toISOString(),
    };
    try {
      await this.redis.set(key, list, NEW_COUNT_CACHE_TTL_SECONDS);
    } catch (err) {
      this.logger.warn(`new-count cache write failed: ${(err as Error).message}`);
    }
    return list;
  }
}
