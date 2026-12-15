import { PrismaClient } from '@prisma/client';
import { BODY_TYPES, BODY_TYPE_ALIASES } from '../common/options/body-type.options';
import { normalizeOption } from '../common/options';
import {
  BACKFILL_PAGE_SIZE,
  assertDatabaseUrl,
  forEachCursorPage,
  incrementCounter,
  isApplyMode,
  printSummary,
  toSortedRecord,
} from './backfill.utils';

export interface BodyTypeMappingResult {
  next: string | null;
  changed: boolean;
  unknown?: string;
}

/**
 * Pure mapping function:
 * - Aliases and casing variants -> canonical BODY_TYPES (e.g. 'PICKUP' -> 'TRUCK', 'sedan' -> 'SEDAN').
 * - 'CONVERTIBLE' is canonical and stays 'CONVERTIBLE' (changed = false).
 * - Unknown values are listed in `unknown` and left unchanged.
 */
export function mapBodyTypeForBackfill(
  value: string | null | undefined,
): BodyTypeMappingResult {
  if (value === null || value === undefined) {
    return { next: null, changed: false };
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return { next: value, changed: false, unknown: '<empty>' };
  }

  const canonical = normalizeOption(trimmed, BODY_TYPES, BODY_TYPE_ALIASES);
  if (!canonical) {
    return { next: value, changed: false, unknown: trimmed };
  }

  return { next: canonical, changed: canonical !== value };
}

async function main(): Promise<void> {
  assertDatabaseUrl();
  const apply = isApplyMode();
  const prisma = new PrismaClient();

  try {
    let wouldChange = 0;
    let applied = 0;
    const unmatched = new Map<string, number>();

    const scanned = await forEachCursorPage(
      (cursorId, take) =>
        prisma.listing.findMany({
          where: { bodyType: { not: null } },
          select: { id: true, bodyType: true },
          orderBy: { id: 'asc' },
          take,
          ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
        }),
      async (page) => {
        // Group updates by old value -> { next, ids } so each old value uses one updateMany
        const grouped = new Map<string, { next: string; ids: string[] }>();

        for (const row of page) {
          const res = mapBodyTypeForBackfill(row.bodyType);
          if (res.unknown) {
            incrementCounter(unmatched, res.unknown);
          } else if (res.changed && res.next !== null && row.bodyType !== null) {
            wouldChange += 1;
            const entry = grouped.get(row.bodyType);
            if (entry) {
              entry.ids.push(row.id);
            } else {
              grouped.set(row.bodyType, { next: res.next, ids: [row.id] });
            }
          }
        }

        if (apply && grouped.size > 0) {
          const ops = [...grouped.entries()].map(([oldValue, { next, ids }]) =>
            prisma.listing.updateMany({
              where: { id: { in: ids }, bodyType: oldValue },
              data: { bodyType: next },
            }),
          );
          const results = await prisma.$transaction(ops);
          for (const r of results) {
            applied += r.count;
          }
        }
      },
      BACKFILL_PAGE_SIZE,
    );

    printSummary({
      script: 'body-type',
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
