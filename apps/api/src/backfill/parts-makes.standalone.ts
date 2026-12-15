import { PrismaClient } from '@prisma/client';
import {
  BACKFILL_PAGE_SIZE,
  assertDatabaseUrl,
  forEachCursorPage,
  incrementCounter,
  isApplyMode,
  printSummary,
  toSortedRecord,
} from './backfill.utils';

export interface BrandRef {
  id: string;
  name: string;
  nameAr: string | null;
  slug: string;
}

export interface BrandLookupIndex {
  byId: Map<string, string>;
  bySlug: Map<string, string>;
  byNameLower: Map<string, string>;
  byNameAr: Map<string, string>;
}

export function buildBrandLookupIndex(brands: readonly BrandRef[]): BrandLookupIndex {
  const byId = new Map<string, string>();
  const bySlug = new Map<string, string>();
  const byNameLower = new Map<string, string>();
  const byNameAr = new Map<string, string>();

  for (const b of brands) {
    byId.set(b.id, b.name);
    bySlug.set(b.slug.toLowerCase(), b.name);
    byNameLower.set(b.name.toLowerCase(), b.name);
    if (b.nameAr && b.nameAr.trim()) {
      byNameAr.set(b.nameAr.trim(), b.name);
    }
  }

  return { byId, bySlug, byNameLower, byNameAr };
}

export interface PartsMakesMappingResult {
  next: string[];
  changed: boolean;
  unknown: string[];
}

/**
 * Pure mapping function matching PartMakesNormalizer rules:
 * - 'all' (any case) -> ['all'] when present with other valid entries
 * - Brand.id exact, Brand.slug case-insensitive, Brand.name case-insensitive, Brand.nameAr trimmed exact -> Brand.name
 * - Unknown values are recorded in `unknown` and preserved unchanged (never dropped silently).
 */
export function mapPartCompatibleMakes(
  values: readonly string[],
  index: BrandLookupIndex,
): PartsMakesMappingResult {
  if (values.length === 0) {
    return { next: [], changed: false, unknown: [] };
  }

  const unknown: string[] = [];
  const mapped: string[] = [];
  const seen = new Set<string>();
  let hasAll = false;

  for (const raw of values) {
    const trimmed = raw.trim();
    if (!trimmed) {
      unknown.push(raw);
      continue;
    }
    const lower = trimmed.toLowerCase();
    if (lower === 'all') {
      hasAll = true;
      continue;
    }

    const canonical =
      index.byId.get(trimmed) ??
      index.bySlug.get(lower) ??
      index.byNameLower.get(lower) ??
      index.byNameAr.get(trimmed);

    if (!canonical) {
      unknown.push(trimmed);
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        mapped.push(trimmed);
      }
      continue;
    }

    if (!seen.has(canonical)) {
      seen.add(canonical);
      mapped.push(canonical);
    }
  }

  const next = hasAll && unknown.length === 0 ? ['all'] : hasAll ? ['all', ...mapped] : mapped;
  const changed =
    next.length !== values.length || next.some((item, idx) => item !== values[idx]);

  return { next, changed, unknown };
}

async function main(): Promise<void> {
  assertDatabaseUrl();
  const apply = isApplyMode();
  const prisma = new PrismaClient();

  try {
    const brands = await prisma.brand.findMany({
      select: { id: true, name: true, nameAr: true, slug: true },
    });
    const index = buildBrandLookupIndex(brands);

    let wouldChange = 0;
    let applied = 0;
    const unmatched = new Map<string, number>();

    const scanned = await forEachCursorPage(
      (cursorId, take) =>
        prisma.sparePart.findMany({
          select: { id: true, compatibleMakes: true },
          orderBy: { id: 'asc' },
          take,
          ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
        }),
      async (page) => {
        const updates: Array<{ id: string; compatibleMakes: string[] }> = [];

        for (const row of page) {
          const result = mapPartCompatibleMakes(row.compatibleMakes, index);
          for (const u of result.unknown) {
            incrementCounter(unmatched, u);
          }
          if (result.changed) {
            wouldChange += 1;
            updates.push({ id: row.id, compatibleMakes: result.next });
          }
        }

        if (apply && updates.length > 0) {
          await prisma.$transaction(
            updates.map((item) =>
              prisma.sparePart.update({
                where: { id: item.id },
                data: { compatibleMakes: item.compatibleMakes },
              }),
            ),
          );
          applied += updates.length;
        }
      },
      BACKFILL_PAGE_SIZE,
    );

    printSummary({
      script: 'parts-makes',
      mode: apply ? 'apply' : 'dry-run',
      scanned,
      wouldChange,
      applied,
      unmatched: toSortedRecord(unmatched),
    });
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
