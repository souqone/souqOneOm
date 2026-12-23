import { roundPoint } from '../locations/nearest-wilaya';
import { PrismaService } from '../prisma/prisma.service';
import { FEED_ENTITY_CONFIG, FeedEntityType, isFeedEntityType } from './home-feed.constants';

/** On a feed row: the seller has a better copy of the same ad, and the home shows that one. */
export const DUPLICATE_FLAG = 'DUPLICATE';

/** Dedupe keys looked into per round trip. */
const KEYS_PER_READ = 500;

/**
 * Columns that change when the same ad is posted again. Every other column is something the
 * seller said about the ad, so a column added later tells two ads apart until it is listed here.
 */
const NOT_ABOUT_THE_AD: ReadonlySet<string> = new Set([
  'id',
  'slug',
  'createdAt',
  'updatedAt',
  'version',
  'viewCount',
  'isPremium',
  'featuredUntil',
  'moderationReason',
  'moderatedAt',
  'moderatedById',
  'profileImageUrl',
  // Compared together, as a place.
  'latitude',
  'longitude',
]);

type ListingRow = Record<string, unknown> & { id: string };

type ListingRowsDelegate = {
  findMany(args: { where: { id: { in: string[] } } }): Promise<ListingRow[]>;
};

export interface AdCopy {
  /** The feed row's id. */
  id: string;
  /** Equal for two posts of the same ad. */
  fingerprint: string;
  baseScore: number;
  publishedAt: Date;
}

function comparable(value: unknown): unknown {
  if (typeof value === 'string') return value.trim().toLowerCase().replace(/\s+/g, ' ');
  // Features and the like: the order they were ticked in says nothing.
  if (Array.isArray(value)) return value.map(comparable).sort();
  return value;
}

/**
 * Everything the seller wrote and picked, so two ads of one seller match only when a buyer could
 * not tell them apart by reading them. The map pin counts to about 1 km, because it is dropped by
 * hand on each post.
 */
export function adFingerprint(entityType: FeedEntityType, row: Record<string, unknown>): string {
  const facts = Object.keys(row)
    .filter((column) => !NOT_ABOUT_THE_AD.has(column))
    .sort()
    .map((column) => [column, comparable(row[column])]);
  const { latitude, longitude } = row;
  const place = typeof latitude === 'number' && typeof longitude === 'number' ? roundPoint(latitude, longitude) : null;
  return JSON.stringify([entityType, place, facts]);
}

/** Every copy but the best of each ad: highest base score, then newest, then smallest id. */
export function pickDuplicateLosers(copies: readonly AdCopy[]): string[] {
  const byAd = new Map<string, AdCopy[]>();
  for (const copy of copies) {
    byAd.set(copy.fingerprint, [...(byAd.get(copy.fingerprint) ?? []), copy]);
  }
  return [...byAd.values()].flatMap((sameAd) =>
    sameAd
      .sort(
        (a, b) =>
          b.baseScore - a.baseScore ||
          b.publishedAt.getTime() - a.publishedAt.getTime() ||
          a.id.localeCompare(b.id),
      )
      .slice(1)
      .map((copy) => copy.id),
  );
}

/** By feed key, from the listing tables: the card kept on a feed row leaves out the description. */
async function readFingerprints(
  prisma: PrismaService,
  rows: readonly { entityType: string; entityId: string }[],
): Promise<Map<string, string>> {
  const idsByType = new Map<FeedEntityType, string[]>();
  for (const { entityType, entityId } of rows) {
    if (!isFeedEntityType(entityType)) continue;
    idsByType.set(entityType, [...(idsByType.get(entityType) ?? []), entityId]);
  }
  const fingerprints = new Map<string, string>();
  await Promise.all(
    [...idsByType].map(async ([entityType, ids]) => {
      const delegate = prisma[FEED_ENTITY_CONFIG[entityType].delegate] as unknown as ListingRowsDelegate;
      for (const row of await delegate.findMany({ where: { id: { in: ids } } })) {
        fingerprints.set(`${entityType}:${row.id}`, adFingerprint(entityType, row));
      }
    }),
  );
  return fingerprints;
}

/** Visible feed rows of ads that share a seller, a title and a price: few, and cheap to find. */
async function readSuspects(prisma: PrismaService): Promise<AdCopy[]> {
  const groups = await prisma.$queryRaw<{ dedupeKey: string }[]>`
    SELECT "dedupeKey" FROM "feed_items"
    WHERE "isVisible" = true AND "dedupeKey" IS NOT NULL
    GROUP BY "dedupeKey" HAVING COUNT(*) > 1`;
  const suspects: AdCopy[] = [];
  for (let i = 0; i < groups.length; i += KEYS_PER_READ) {
    const keys = groups.slice(i, i + KEYS_PER_READ).map((g) => g.dedupeKey);
    const rows = await prisma.feedItem.findMany({
      where: { isVisible: true, dedupeKey: { in: keys } },
      select: { id: true, entityType: true, entityId: true, baseScore: true, publishedAt: true },
    });
    const fingerprints = await readFingerprints(prisma, rows);
    for (const { id, entityType, entityId, baseScore, publishedAt } of rows) {
      const fingerprint = fingerprints.get(`${entityType}:${entityId}`);
      if (fingerprint) suspects.push({ id, fingerprint, baseScore, publishedAt });
    }
  }
  return suspects;
}

/**
 * Flags every copy of an ad but the best one, and takes the flag off rows that are no longer a
 * copy. One statement, so no reader finds an ad with both of its copies on or both off. Returns
 * how many rows carry the flag.
 */
export async function markDuplicates(prisma: PrismaService): Promise<number> {
  const losers = pickDuplicateLosers(await readSuspects(prisma));
  await prisma.$executeRaw`
    UPDATE "feed_items"
    SET "penaltyFlags" = CASE
      WHEN "id" = ANY(${losers}::text[]) THEN array_append("penaltyFlags", ${DUPLICATE_FLAG})
      ELSE array_remove("penaltyFlags", ${DUPLICATE_FLAG})
    END
    WHERE ("id" = ANY(${losers}::text[])) <> (${DUPLICATE_FLAG} = ANY("penaltyFlags"))`;
  return losers.length;
}
