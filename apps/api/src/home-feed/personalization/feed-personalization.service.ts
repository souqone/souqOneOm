import { Injectable } from '@nestjs/common';
import { FeedSubjectType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { FeedInterestsService, FeedSubject } from '../api/feed-interests.service';
import { deleteFeedPersonalData, deleteViewerLogs } from '../feed-personal-data';

export interface PersonalizationState {
  enabled: boolean;
  updatedAt: string | null;
}

/**
 * The "ads based on your interests" switch and the
 * clear button, for an account or a guest device. On by
 * default. Turning it off and clearing both delete the interests and the
 * search history at once; clearing keeps the switch as it is.
 */
@Injectable()
export class FeedPersonalizationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async get(subject: FeedSubject): Promise<PersonalizationState> {
    const row = await this.prisma.feedPersonalizationSetting.findUnique({
      where: { subjectType_subjectId: { subjectType: subject.type, subjectId: subject.id } },
      select: { enabled: true, updatedAt: true },
    });
    return { enabled: row?.enabled ?? true, updatedAt: row?.updatedAt.toISOString() ?? null };
  }

  async set(subject: FeedSubject, enabled: boolean): Promise<PersonalizationState> {
    const cleared = await this.prisma.$transaction(async (tx) => {
      const row = await tx.feedPersonalizationSetting.upsert({
        where: { subjectType_subjectId: { subjectType: subject.type, subjectId: subject.id } },
        create: { subjectType: subject.type, subjectId: subject.id, enabled },
        update: { enabled },
        select: { enabled: true, updatedAt: true },
      });
      const subjects = enabled ? [] : await this.deleteData(tx, subject);
      return { row, subjects };
    });
    await this.dropCaches([subject, ...cleared.subjects]);
    return { enabled: cleared.row.enabled, updatedAt: cleared.row.updatedAt.toISOString() };
  }

  async clear(subject: FeedSubject): Promise<void> {
    const subjects = await this.prisma.$transaction((tx) => this.deleteData(tx, subject));
    await this.dropCaches([subject, ...subjects]);
  }

  /** Returns the linked devices whose data went too, so their caches can be dropped. */
  private async deleteData(
    tx: Parameters<Parameters<PrismaService['$transaction']>[0]>[0],
    subject: FeedSubject,
  ): Promise<FeedSubject[]> {
    if (subject.type === FeedSubjectType.USER) {
      // The same helper as account deletion, keeping the switch and the listings.
      const links = await tx.feedDeviceLink.findMany({
        where: { userId: subject.id },
        select: { deviceId: true },
      });
      await deleteFeedPersonalData(tx, subject.id, { wholeAccount: false });
      return links.map((l) => ({ type: FeedSubjectType.DEVICE, id: l.deviceId }));
    }
    const where = { subjectType: subject.type, subjectId: subject.id };
    await tx.userInterest.deleteMany({ where });
    await tx.userSearchEvent.deleteMany({ where });
    await deleteViewerLogs(tx, [where]);
    return [];
  }

  private async dropCaches(subjects: readonly FeedSubject[]): Promise<void> {
    await Promise.all(subjects.map((s) => this.redis.del(FeedInterestsService.cacheKey(s))));
  }
}
