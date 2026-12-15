import { PrismaClient } from '@prisma/client';
import {
  EQUIPMENT_MAKES,
  normalizeEquipmentMake,
} from '../common/options/equipment-make.options';
import {
  BACKFILL_PAGE_SIZE,
  assertDatabaseUrl,
  forEachCursorPage,
  incrementCounter,
  isApplyMode,
  printSummary,
  toSortedRecord,
} from './backfill.utils';

const CANONICAL_KEYS = new Set<string>(EQUIPMENT_MAKES.map((m) => m.key));

export interface EquipmentMakeMappingResult {
  next: string | null;
  changed: boolean;
  unknown?: string;
}

/**
 * Pure mapping function:
 * - Resolves known equipment make aliases (e.g. 'CAT', 'cat', 'كاتربيلر') to canonical key ('Caterpillar').
 * - Leaves already canonical keys unchanged.
 * - Leaves custom seller-typed makes unchanged and lists them in `unknown` for visibility.
 */
export function mapEquipmentMakeForBackfill(
  value: string | null | undefined,
): EquipmentMakeMappingResult {
  if (value === null || value === undefined) {
    return { next: null, changed: false };
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return { next: value, changed: false, unknown: '<empty>' };
  }

  const normalized = normalizeEquipmentMake(trimmed);
  if (normalized && CANONICAL_KEYS.has(normalized)) {
    return { next: normalized, changed: normalized !== value };
  }

  return { next: value, changed: false, unknown: trimmed };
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
        prisma.equipmentListing.findMany({
          where: { make: { not: null } },
          select: { id: true, make: true },
          orderBy: { id: 'asc' },
          take,
          ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
        }),
      async (page) => {
        const grouped = new Map<string, { next: string; ids: string[] }>();

        for (const row of page) {
          const res = mapEquipmentMakeForBackfill(row.make);
          if (res.unknown) {
            incrementCounter(unmatched, res.unknown);
          } else if (res.changed && res.next !== null && row.make !== null) {
            wouldChange += 1;
            const entry = grouped.get(row.make);
            if (entry) {
              entry.ids.push(row.id);
            } else {
              grouped.set(row.make, { next: res.next, ids: [row.id] });
            }
          }
        }

        if (apply && grouped.size > 0) {
          const ops = [...grouped.entries()].map(([oldValue, { next, ids }]) =>
            prisma.equipmentListing.updateMany({
              where: { id: { in: ids }, make: oldValue },
              data: { make: next },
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
      script: 'equipment-makes',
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
