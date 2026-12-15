import { PrismaClient } from '@prisma/client';
import { CANCELLATION_POLICIES } from '../../src/common/options/cancellation-policy.options';
import {
  BACKFILL_BATCH_SIZE,
  assertDatabaseUrl,
  incrementCounter,
  isApplyMode,
  printSummary,
  runInBatches,
  toSortedRecord,
} from './backfill.utils';

const ALLOWED_POLICIES = new Set<string>(CANCELLATION_POLICIES);

export interface CancellationPolicyMappingResult {
  next: string | null;
  changed: boolean;
  unknown?: string;
}

/**
 * Pure mapping function (D9 = delete FREE):
 * - 'FREE' (any case, trimmed) -> null (changed = true)
 * - canonical CANCELLATION_POLICIES -> unchanged (changed = false)
 * - any other non-null value -> unchanged, reported in `unknown`
 */
export function mapCancellationPolicyForBackfill(
  value: string | null | undefined,
): CancellationPolicyMappingResult {
  if (value === null || value === undefined) {
    return { next: null, changed: false };
  }
  const trimmed = value.trim();
  const upper = trimmed.toUpperCase();
  if (upper === 'FREE') {
    return { next: null, changed: true };
  }
  if (ALLOWED_POLICIES.has(trimmed)) {
    return { next: trimmed, changed: false };
  }
  return { next: value, changed: false, unknown: trimmed || '<empty>' };
}

async function main(): Promise<void> {
  assertDatabaseUrl();
  const apply = isApplyMode();
  const prisma = new PrismaClient();

  try {
    const rows = await prisma.listing.findMany({
      where: { cancellationPolicy: { not: null } },
      select: { id: true, cancellationPolicy: true },
    });

    const updates: Array<{ id: string; cancellationPolicy: null }> = [];
    const unmatched = new Map<string, number>();

    for (const row of rows) {
      const res = mapCancellationPolicyForBackfill(row.cancellationPolicy);
      if (res.unknown) {
        incrementCounter(unmatched, res.unknown);
      } else if (res.changed) {
        updates.push({ id: row.id, cancellationPolicy: null });
      }
    }

    let applied = 0;
    if (apply && updates.length > 0) {
      applied = await runInBatches(updates, BACKFILL_BATCH_SIZE, async (batch) => {
        await prisma.$transaction(
          batch.map((item) =>
            prisma.listing.update({
              where: { id: item.id },
              data: { cancellationPolicy: item.cancellationPolicy },
            }),
          ),
        );
      });
    }

    printSummary({
      script: 'cancellation-policy',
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
