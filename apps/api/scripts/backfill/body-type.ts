import { PrismaClient } from '@prisma/client';
import { BODY_TYPES, BODY_TYPE_ALIASES } from '../../src/common/options/body-type.options';
import { normalizeOption } from '../../src/common/options';
import {
  BACKFILL_BATCH_SIZE,
  assertDatabaseUrl,
  incrementCounter,
  isApplyMode,
  printSummary,
  runInBatches,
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
    const rows = await prisma.listing.findMany({
      where: { bodyType: { not: null } },
      select: { id: true, bodyType: true },
    });

    const updates: Array<{ id: string; bodyType: string }> = [];
    const unmatched = new Map<string, number>();

    for (const row of rows) {
      const res = mapBodyTypeForBackfill(row.bodyType);
      if (res.unknown) {
        incrementCounter(unmatched, res.unknown);
      } else if (res.changed && res.next !== null) {
        updates.push({ id: row.id, bodyType: res.next });
      }
    }

    let applied = 0;
    if (apply && updates.length > 0) {
      applied = await runInBatches(updates, BACKFILL_BATCH_SIZE, async (batch) => {
        await prisma.$transaction(
          batch.map((item) =>
            prisma.listing.update({
              where: { id: item.id },
              data: { bodyType: item.bodyType },
            }),
          ),
        );
      });
    }

    printSummary({
      script: 'body-type',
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
