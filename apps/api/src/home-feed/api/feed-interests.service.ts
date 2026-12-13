import { Injectable, Logger } from '@nestjs/common';
import { FeedSubjectType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import {
  buildInterestProfile,
  EMPTY_PROFILE,
  InterestProfile,
  InterestRow,
} from '../ranking/feed-personalization';

/** P2: a viewer's interests are cached 10 minutes. */
export const INTEREST_CACHE_TTL_SECONDS = 10 * 60;
const CACHE_PREFIX = 'home:feed:int';
/** More rows than this for one viewer is not expected; the strongest win. */
const MAX_INTEREST_ROWS = 500;

export interface FeedSubject {
  type: FeedSubjectType;
  id: string;
}

interface CachedInterests {
  enabled: boolean;
  rows: Array<{ dimension: string; key: string; weight: number; updatedAt: string }>;
}

/**
 * Reads what a viewer is interested in (plan 4.2). Personalization is on by
 * default (D6); the switch lives in feed_personalization_settings. Any
 * failure gives an empty profile, so the home falls back to the global order
 * and never fails because of personalization (plan 4.6).
 */
@Injectable()
export class FeedInterestsService {
  private readonly logger = new Logger(FeedInterestsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  static cacheKey(subject: FeedSubject): string {
    return `${CACHE_PREFIX}:${subject.type}:${subject.id}`;
  }

  async profile(subject: FeedSubject | null, now: Date): Promise<{ profile: InterestProfile; enabled: boolean }> {
    if (!subject) return { profile: EMPTY_PROFILE, enabled: false };
    try {
      const key = FeedInterestsService.cacheKey(subject);
      let data = await this.redis.get<CachedInterests>(key);
      if (!data) {
        const [setting, rows] = await Promise.all([
          this.prisma.feedPersonalizationSetting.findUnique({
            where: { subjectType_subjectId: { subjectType: subject.type, subjectId: subject.id } },
            select: { enabled: true },
          }),
          this.prisma.userInterest.findMany({
            where: { subjectType: subject.type, subjectId: subject.id },
            select: { dimension: true, key: true, weight: true, updatedAt: true },
            orderBy: { weight: 'desc' },
            take: MAX_INTEREST_ROWS,
          }),
        ]);
        data = {
          enabled: setting?.enabled ?? true,
          rows: rows.map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() })),
        };
        await this.redis.set(key, data, INTEREST_CACHE_TTL_SECONDS);
      }
      if (!data.enabled) return { profile: EMPTY_PROFILE, enabled: false };
      const rows: InterestRow[] = data.rows.map((r) => ({ ...r, updatedAt: new Date(r.updatedAt) }));
      return { profile: buildInterestProfile(rows, now), enabled: true };
    } catch (err) {
      this.logger.warn(`home interests lookup failed: ${(err as Error).message}`);
      return { profile: EMPTY_PROFILE, enabled: false };
    }
  }
}
