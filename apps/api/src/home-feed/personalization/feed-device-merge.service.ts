import { Injectable, Logger } from '@nestjs/common';
import { FeedSubjectType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { FeedInterestsService } from '../api/feed-interests.service';
import { INTEREST_MAX_WEIGHT } from '../events/feed-interests.writer';
import { INTEREST_HALF_LIFE_DAYS } from '../ranking/feed-ranking.config';

/** A device and account seen together skip the database check for this long. */
const MERGED_MARK_TTL_SECONDS = 30 * 24 * 3600;
const MERGED_MARK_PREFIX = 'home:merged';

export type DeviceMergeResult = 'merged' | 'linked' | 'already' | 'skipped';

/**
 * Contract section 3: when a request carries a token and X-Device-Id
 * together, the device's interests join the account once, and the device is
 * marked as merged (feed_device_links). There is no merge endpoint.
 *
 * - The link is written in the same transaction as the copy, and its unique
 *   key makes a second request at the same moment roll back, so it runs once.
 * - Weights are copied as they stand today (decayed) and added to the
 *   account's own, under the same cap as the event writer.
 * - Nothing is copied when the device or the account has personalization
 *   off, or when the device was already merged into another account (a
 *   shared phone); the link is still written so deleting the account also
 *   clears this device's history.
 * - Never fails the request that triggered it.
 */
@Injectable()
export class FeedDeviceMergeService {
  private readonly logger = new Logger(FeedDeviceMergeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async mergeIfNeeded(
    userId: string | null,
    deviceId: string | null,
    now = new Date(),
  ): Promise<DeviceMergeResult> {
    if (!userId || !deviceId) return 'skipped';
    const mark = `${MERGED_MARK_PREFIX}:${deviceId}:${userId}`;
    try {
      if (this.redis.isReady() && (await this.redis.getClient().exists(mark))) return 'already';
      const result = await this.merge(userId, deviceId, now);
      if (this.redis.isReady())
        await this.redis.getClient().set(mark, '1', 'EX', MERGED_MARK_TTL_SECONDS);
      if (result === 'merged')
        await this.redis.del(
          FeedInterestsService.cacheKey({ type: FeedSubjectType.USER, id: userId }),
        );
      return result;
    } catch (err) {
      this.logger.warn(`home device merge failed: ${(err as Error).message}`);
      return 'skipped';
    }
  }

  private async merge(userId: string, deviceId: string, now: Date): Promise<DeviceMergeResult> {
    const existing = await this.prisma.feedDeviceLink.findMany({
      where: { deviceId },
      select: { userId: true },
    });
    if (existing.some((l) => l.userId === userId)) return 'already';

    const settings = await this.prisma.feedPersonalizationSetting.findMany({
      where: {
        OR: [
          { subjectType: FeedSubjectType.DEVICE, subjectId: deviceId },
          { subjectType: FeedSubjectType.USER, subjectId: userId },
        ],
      },
      select: { enabled: true },
    });
    const copy = existing.length === 0 && settings.every((s) => s.enabled);
    const halfLifeSeconds = INTEREST_HALF_LIFE_DAYS * 86_400;

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.feedDeviceLink.create({ data: { deviceId, userId, mergedAt: now } });
        if (!copy) return;
        await tx.$executeRaw`
          INSERT INTO "user_interests" ("id", "subjectType", "subjectId", "dimension", "key", "weight", "updatedAt")
          SELECT gen_random_uuid()::text, 'USER'::"FeedSubjectType", ${userId}, d."dimension", d."key",
                 LEAST(${INTEREST_MAX_WEIGHT}::float8, GREATEST(${-INTEREST_MAX_WEIGHT}::float8,
                   d."weight" * power(0.5::float8,
                     GREATEST(0, EXTRACT(EPOCH FROM (${now}::timestamp - d."updatedAt")))::float8 / ${halfLifeSeconds}::float8))),
                 ${now}
          FROM "user_interests" d
          WHERE d."subjectType" = 'DEVICE'::"FeedSubjectType" AND d."subjectId" = ${deviceId}
          ON CONFLICT ("subjectType", "subjectId", "dimension", "key") DO UPDATE SET
            "weight" = LEAST(${INTEREST_MAX_WEIGHT}::float8, GREATEST(${-INTEREST_MAX_WEIGHT}::float8,
              "user_interests"."weight" * power(0.5::float8,
                GREATEST(0, EXTRACT(EPOCH FROM (EXCLUDED."updatedAt" - "user_interests"."updatedAt")))::float8
                  / ${halfLifeSeconds}::float8)
              + EXCLUDED."weight")),
            "updatedAt" = GREATEST(EXCLUDED."updatedAt", "user_interests"."updatedAt")`;
      });
    } catch (err) {
      // Another request linked the same pair first; it did the copy.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
        return 'already';
      throw err;
    }
    return copy ? 'merged' : 'linked';
  }
}
