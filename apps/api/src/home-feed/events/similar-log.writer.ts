import { Injectable, Logger } from '@nestjs/common';
import { FeedSubjectType, Prisma, SimilarAction } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { FeedSubject } from '../api/feed-interests.service';
import { FeedEntityType } from '../home-feed.constants';
import { areFeedEventsEnabled } from './feed-events.constants';
import { FeedInterestsWriter } from './feed-interests.writer';
import { omanStatDay } from './feed-stat-day';

/** One ranked ad of a serving, with what placed it there. */
export interface ServedItem {
  key: string;
  position: number;
  level: string;
  similarity: number;
  score: number;
}

export interface Serving {
  id: string;
  entityType: FeedEntityType;
  entityId: string;
  version: string;
  items: ServedItem[];
}

/** An ad that was shown in a similar row or opened, as an accepted event says it. */
export interface ViewedAd {
  entityType: FeedEntityType;
  entityId: string;
  at: Date;
  /** Set when it happened in a similar row. */
  similar: { servingId: string; position: number } | null;
}

export interface ViewedAds {
  shown: readonly ViewedAd[];
  opened: readonly ViewedAd[];
}

export const viewerKeyOf = (subject: FeedSubject): string => `${subject.type}:${subject.id}`;

/**
 * What the similar rows served, and what was done with them. Nothing names a viewer who turned
 * personalization off. No write here may fail the request that caused it.
 */
@Injectable()
export class SimilarLogWriter {
  private readonly logger = new Logger(SimilarLogWriter.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly interests: FeedInterestsWriter,
  ) {}

  async recordServing(serving: Serving): Promise<void> {
    if (!areFeedEventsEnabled()) return;
    await this.safely('serving', () =>
      this.prisma.similarServing.create({
        data: { ...serving, items: serving.items as unknown as Prisma.InputJsonValue },
      }),
    );
  }

  async recordViews(subject: FeedSubject, { shown, opened }: ViewedAds): Promise<void> {
    if (shown.length === 0 && opened.length === 0) return;
    await this.safely('views', async () => {
      const viewerKey = (await this.interests.isEnabled(subject)) ? viewerKeyOf(subject) : null;
      await this.writeSimilarEvents(viewerKey, shown, opened);
      if (viewerKey && opened.length > 0) {
        await this.prisma.listingViewLog.createMany({
          data: opened.map(({ entityType, entityId, at }) => ({
            viewerKey,
            entityType,
            entityId,
            day: new Date(omanStatDay(at)),
          })),
          skipDuplicates: true,
        });
      }
    });
  }

  /** A favourite or a chat, wherever it happened: the stats join it to an open in a similar row. */
  async recordContact(userId: string, entityType: FeedEntityType, entityId: string, at: Date): Promise<void> {
    await this.safely('contact', async () => {
      const subject: FeedSubject = { type: FeedSubjectType.USER, id: userId };
      if (!(await this.interests.isEnabled(subject))) return;
      await this.prisma.similarEvent.create({
        data: { action: SimilarAction.CONTACT, entityType, entityId, viewerKey: viewerKeyOf(subject), at },
      });
    });
  }

  /** Keeps the events whose serving really held the ad. */
  private async writeSimilarEvents(
    viewerKey: string | null,
    shown: readonly ViewedAd[],
    opened: readonly ViewedAd[],
  ): Promise<void> {
    const inRows = [
      ...shown.map((ad) => ({ ad, action: SimilarAction.IMPRESSION })),
      ...opened.map((ad) => ({ ad, action: SimilarAction.OPEN })),
    ].flatMap(({ ad, action }) => (ad.similar ? [{ ...ad, ...ad.similar, action }] : []));
    if (inRows.length === 0) return;

    const servings = await this.prisma.similarServing.findMany({
      where: { id: { in: [...new Set(inRows.map((row) => row.servingId))] } },
      select: { id: true, items: true },
    });
    const served = new Map(
      servings.map(({ id, items }) => [id, new Set((items as unknown as ServedItem[]).map((item) => item.key))]),
    );
    const data = inRows
      .filter((row) => served.get(row.servingId)?.has(`${row.entityType}:${row.entityId}`))
      .map(({ servingId, entityType, entityId, position, action, at }) => ({
        servingId,
        entityType,
        entityId,
        position,
        action,
        viewerKey,
        at,
      }));
    if (data.length > 0) await this.prisma.similarEvent.createMany({ data });
  }

  private async safely(what: string, write: () => Promise<unknown>): Promise<void> {
    try {
      await write();
    } catch (err) {
      this.logger.warn(`similar ${what} not recorded: ${(err as Error).message}`);
    }
  }
}
