import { PrismaClient } from '@prisma/client';
import {
  EQUIPMENT_MAKES,
  normalizeEquipmentMake,
} from '../../src/common/options/equipment-make.options';
import {
  BACKFILL_BATCH_SIZE,
  assertDatabaseUrl,
  incrementCounter,
  isApplyMode,
  printSummary,
  runInBatches,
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
    const rows = await prisma.equipmentListing.findMany({
      where: { make: { not: null } },
      select: { id: true, make: true },
    });

    const updates: Array<{ id: string; make: string }> = [];
    const unmatched = new Map<string, number>();

    for (const row of rows) {
      const res = mapEquipmentMakeForBackfill(row.make);
      if (res.unknown) {
        incrementCounter(unmatched, res.unknown);
      } else if (res.changed && res.next !== null) {
        updates.push({ id: row.id, make: res.next });
      }
    }

    let applied = 0;
    if (apply && updates.length > 0) {
      applied = await runInBatches(updates, BACKFILL_BATCH_SIZE, async (batch) => {
        await prisma.$transaction(
          batch.map((item) =>
            prisma.equipmentListing.update({
              where: { id: item.id },
              data: { make: item.make },
            }),
          ),
        );
      });
    }

    printSummary({
      script: 'equipment-makes',
      mode: apply ? 'apply' : 'dry-run',
      scanned: rows.length,
      wouldChange: updates.length,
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
