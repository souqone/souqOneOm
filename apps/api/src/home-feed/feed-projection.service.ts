import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { VisibilityRow, isVisibleForSearch } from '../search/search-visibility';
import { matchesFeedOnlyRule } from './feed-visibility';
import { buildFeedCard } from './feed-card';
import {
  DEFAULT_TRUST,
  baseScore,
  dedupeKey,
  feedImageCount,
  feedPrice,
  freshnessScore,
  qualityScore,
} from './feed-scoring';
import { FEED_ENTITY_CONFIG, FeedEntityType } from './home-feed.constants';

type FindUniqueDelegate = {
  findUnique(args: {
    where: { id: string };
    include: object;
  }): Promise<Record<string, unknown> | null>;
};

export type ProjectionResult = 'upserted-visible' | 'upserted-hidden' | 'removed';

const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);

const finite = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

/**
 * Writes one listing into feed_items from the listing's current database row:
 * the job carries only the entity id, so an old event can never write old data
 * over newer data. Visibility follows the search policy including the
 * owner's account status. A listing that no longer exists is removed.
 *
 * Trust, popularity and penalties belong to the score cron; this keeps the
 * values already stored (or the defaults for a new row) and recomputes the base
 * score with the new quality and freshness, so a new listing ranks right away.
 */
@Injectable()
export class FeedProjectionService {
  private readonly logger = new Logger(FeedProjectionService.name);

  constructor(private readonly prisma: PrismaService) {}

  async project(
    entityType: FeedEntityType,
    entityId: string,
    now: Date = new Date(),
  ): Promise<ProjectionResult> {
    const config = FEED_ENTITY_CONFIG[entityType];
    const delegate = (this.prisma as unknown as Record<string, FindUniqueDelegate>)[
      config.delegate
    ];
    const row = await delegate.findUnique({ where: { id: entityId }, include: config.include });

    if (!row) {
      await this.prisma.feedItem.deleteMany({ where: { entityType, entityId } });
      return 'removed';
    }

    const sellerId = row[config.ownerField];
    if (typeof sellerId !== 'string' || !sellerId) {
      this.logger.warn(`FEED_PROJECTION_NO_OWNER entityType=${entityType} entityId=${entityId}`);
      await this.prisma.feedItem.deleteMany({ where: { entityType, entityId } });
      return 'removed';
    }

    const owner = await this.prisma.user.findUnique({
      where: { id: sellerId },
      select: { status: true },
    });
    const isSearchVisible = isVisibleForSearch(
      config.index,
      row as unknown as VisibilityRow,
      owner?.status ?? null,
    );
    const isVisible = isSearchVisible && matchesFeedOnlyRule(entityType, row);

    const existing = await this.prisma.feedItem.findUnique({
      where: { entityType_entityId: { entityType, entityId } },
      select: { trustScore: true, popularityScore: true, penaltyFlags: true },
    });

    const publishedAt =
      row.createdAt instanceof Date ? row.createdAt : new Date(String(row.createdAt));
    const price = feedPrice(row);
    const quality = qualityScore(entityType, row);
    const trust = existing?.trustScore ?? DEFAULT_TRUST;
    const popularity = existing?.popularityScore ?? 0;
    const penaltyFlags = existing?.penaltyFlags ?? [];

    const data = {
      sellerId,
      section: config.section,
      subKey: config.subKey(row),
      modelKey: config.modelKey(row),
      dealType: text(row.dealType),
      governorateId: (row.governorateId as number | null) ?? null,
      wilayaId: (row.wilayaId as number | null) ?? null,
      latitude: finite(row.latitude),
      longitude: finite(row.longitude),
      price: price === null ? null : new Prisma.Decimal(price),
      imageCount: feedImageCount(row),
      publishedAt,
      qualityScore: quality,
      baseScore: baseScore({
        freshness: freshnessScore(entityType, publishedAt, now),
        quality,
        trust,
        popularity,
        penaltyFlags,
      }),
      dedupeKey: dedupeKey(sellerId, row.title, price),
      isVisible,
      cardPayload: buildFeedCard(entityType, row) as Prisma.InputJsonValue,
    };

    await this.prisma.feedItem.upsert({
      where: { entityType_entityId: { entityType, entityId } },
      create: { entityType, entityId, ...data },
      update: data,
    });
    return isVisible ? 'upserted-visible' : 'upserted-hidden';
  }
}
