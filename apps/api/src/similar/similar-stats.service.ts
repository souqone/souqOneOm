import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { FEED_ENTITY_CONFIG, FeedEntityType } from '../home-feed/home-feed.constants';
import { PrismaService } from '../prisma/prisma.service';
import { SIMILAR_DEFAULT_LIMIT } from './similar.constants';

/**
 * When the next stages of the recommendations have enough data, over the last 90 days: these are
 * our own starting points, not numbers from research.
 */
export const NEXT_STAGE_WINDOW_DAYS = 90;
export const NEXT_STAGE_TARGETS = { impressions: 20_000, opens: 1_000, medianViewersPerAd: 20 } as const;

/** An open counts as contacted when a favourite or a chat on that ad follows within this. */
const CONTACT_WINDOW_HOURS = 24;
/** A phone's clock may run a little ahead of the server's. */
const CLOCK_SKEW_MINUTES = 5;

export interface ServingRow {
  week: Date;
  entityType: string;
  version: string;
  servings: number;
  empty: number;
  short: number;
}

export interface PositionRow {
  week: Date;
  entityType: string;
  version: string;
  position: number;
  shown: number;
  opened: number;
  contacted: number;
}

const sectionOf = <T extends { entityType: string }>({ entityType, ...row }: T) => ({
  section: FEED_ENTITY_CONFIG[entityType as FeedEntityType].section,
  ...row,
});

/** What the similar rows showed and what came of it, per week, section and rule set. */
@Injectable()
export class SimilarStatsService {
  constructor(private readonly prisma: PrismaService) {}

  async read(weeks: number, now: Date) {
    const since = new Date(now.getTime() - weeks * 7 * 86_400_000);
    const windowStart = new Date(now.getTime() - NEXT_STAGE_WINDOW_DAYS * 86_400_000);
    const [servings, positions, totals, viewers] = await Promise.all([
      this.servings(since),
      this.positions(since),
      this.totals(windowStart),
      this.medianViewers(windowStart),
    ]);
    return {
      since: since.toISOString(),
      servings: servings.map(sectionOf),
      positions: positions.map(sectionOf),
      nextStages: { windowDays: NEXT_STAGE_WINDOW_DAYS, targets: NEXT_STAGE_TARGETS, ...totals, viewers },
    };
  }

  private servings(since: Date): Promise<ServingRow[]> {
    return this.prisma.$queryRaw<ServingRow[]>(Prisma.sql`
      SELECT date_trunc('week', "createdAt") AS week, "entityType", version,
             count(*)::int AS servings,
             count(*) FILTER (WHERE jsonb_array_length(items) = 0)::int AS empty,
             count(*) FILTER (WHERE jsonb_array_length(items) < ${SIMILAR_DEFAULT_LIMIT})::int AS short
      FROM similar_servings
      WHERE "createdAt" >= ${since}
      GROUP BY 1, 2, 3
      ORDER BY 1, 2, 3`);
  }

  private positions(since: Date): Promise<PositionRow[]> {
    return this.prisma.$queryRaw<PositionRow[]>(Prisma.sql`
      SELECT date_trunc('week', s."createdAt") AS week, s."entityType", s.version, e.position,
             count(*) FILTER (WHERE e.action = 'IMPRESSION')::int AS shown,
             count(*) FILTER (WHERE e.action = 'OPEN')::int AS opened,
             count(*) FILTER (WHERE e.action = 'OPEN' AND EXISTS (
               SELECT 1 FROM similar_events c
               WHERE c.action = 'CONTACT'
                 AND c."entityType" = e."entityType" AND c."entityId" = e."entityId"
                 AND c.at BETWEEN e.at - make_interval(mins => ${CLOCK_SKEW_MINUTES}::int)
                              AND e.at + make_interval(hours => ${CONTACT_WINDOW_HOURS}::int)
                 AND (c."viewerKey" = e."viewerKey" OR c."viewerKey" IN (
                   SELECT 'USER:' || l."userId" FROM feed_device_links l
                   WHERE 'DEVICE:' || l."deviceId" = e."viewerKey"))
             ))::int AS contacted
      FROM similar_events e
      JOIN similar_servings s ON s.id = e."servingId"
      WHERE e.at >= ${since}
      GROUP BY 1, 2, 3, 4
      ORDER BY 1, 2, 3, 4`);
  }

  private async totals(since: Date): Promise<{ impressions: number; opens: number }> {
    const count = (action: 'IMPRESSION' | 'OPEN') =>
      this.prisma.similarEvent.count({ where: { action, at: { gte: since } } });
    const [impressions, opens] = await Promise.all([count('IMPRESSION'), count('OPEN')]);
    return { impressions, opens };
  }

  /** For each section, how many different viewers the middle visible ad had. */
  private async medianViewers(since: Date): Promise<{ section: string; median: number }[]> {
    return this.prisma.$queryRaw<{ section: string; median: number }[]>(Prisma.sql`
      SELECT section, percentile_cont(0.5) WITHIN GROUP (ORDER BY viewers)::float AS median
      FROM (
        SELECT f.section, count(DISTINCT v."viewerKey") AS viewers
        FROM feed_items f
        LEFT JOIN listing_view_log v
          ON v."entityType" = f."entityType" AND v."entityId" = f."entityId" AND v.day >= ${since}::date
        WHERE f."isVisible"
        GROUP BY f.section, f.id
      ) per_ad
      GROUP BY section
      ORDER BY section`);
  }
}
