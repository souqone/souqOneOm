import { PrismaClient } from '@prisma/client';
import { CANCELLATION_POLICIES } from '../common/options/cancellation-policy.options';
import {
  BACKFILL_PAGE_SIZE,
  assertDatabaseUrl,
  forEachCursorPage,
  incrementCounter,
  isApplyMode,
  printSummary,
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
    let wouldChange = 0;
    let applied = 0;
    const unmatched = new Map<string, number>();

    const scanned = await forEachCursorPage(
      (cursorId, take) =>
        prisma.listing.findMany({
          where: { cancellationPolicy: { not: null } },
          select: { id: true, cancellationPolicy: true },
          orderBy: { id: 'asc' },
          take,
          ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
        }),
      async (page) => {
        const grouped = new Map<string, string[]>();

        for (const row of page) {
          const res = mapCancellationPolicyForBackfill(row.cancellationPolicy);
          if (res.unknown) {
            incrementCounter(unmatched, res.unknown);
          } else if (res.changed && row.cancellationPolicy !== null) {
            wouldChange += 1;
            const ids = grouped.get(row.cancellationPolicy);
            if (ids) {
              ids.push(row.id);
            } else {
              grouped.set(row.cancellationPolicy, [row.id]);
            }
          }
        }

        if (apply && grouped.size > 0) {
          const ops = [...grouped.entries()].map(([oldValue, ids]) =>
            prisma.listing.updateMany({
              where: { id: { in: ids }, cancellationPolicy: oldValue },
              data: { cancellationPolicy: null },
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
      script: 'cancellation-policy',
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
