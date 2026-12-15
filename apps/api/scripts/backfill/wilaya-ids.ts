import { PrismaClient } from '@prisma/client';
import {
  BACKFILL_BATCH_SIZE,
  assertDatabaseUrl,
  incrementCounter,
  isApplyMode,
  normalizeArabicText,
  printSummary,
  runInBatches,
  toSortedRecord,
} from './backfill.utils';

export interface GovernorateRef {
  id: number;
  nameAr: string;
  nameEn: string;
}

export interface WilayaRef {
  id: number;
  governorateId: number;
  nameAr: string;
  nameEn: string;
}

export interface WilayaMatchResult {
  matched: boolean;
  governorateId?: number;
  wilayaId?: number;
  unmatchedKey?: string;
}

/**
 * Pure matcher: resolves text city/governorate to { governorateId, wilayaId }.
 * Normalizes whitespace and Arabic variants (أ/إ/آ -> ا, ة -> ه).
 * If governorate is provided, matches wilaya strictly inside that governorate;
 * if governorate is absent, matches only when the city matches a single unique wilaya.
 */
export function matchWilayaFromText(
  city: string | null | undefined,
  governorate: string | null | undefined,
  governorates: readonly GovernorateRef[],
  wilayas: readonly WilayaRef[],
): WilayaMatchResult {
  const cityRaw = city?.trim() ?? '';
  const govRaw = governorate?.trim() ?? '';
  if (!cityRaw) {
    return { matched: false, unmatchedKey: `city:<empty>|gov:${govRaw || '<empty>'}` };
  }

  const normCity = normalizeArabicText(cityRaw);
  let targetGovId: number | undefined;

  if (govRaw) {
    const normGov = normalizeArabicText(govRaw);
    const gov = governorates.find(
      (g) => normalizeArabicText(g.nameAr) === normGov || normalizeArabicText(g.nameEn) === normGov,
    );
    if (!gov) {
      return { matched: false, unmatchedKey: `gov:${govRaw}` };
    }
    targetGovId = gov.id;
  }

  const candidates = wilayas.filter((w) => {
    if (targetGovId !== undefined && w.governorateId !== targetGovId) return false;
    return (
      normalizeArabicText(w.nameAr) === normCity || normalizeArabicText(w.nameEn) === normCity
    );
  });

  if (candidates.length === 1) {
    return {
      matched: true,
      governorateId: candidates[0].governorateId,
      wilayaId: candidates[0].id,
    };
  }

  return {
    matched: false,
    unmatchedKey: govRaw ? `${govRaw}/${cityRaw}` : cityRaw,
  };
}

interface TextLocationRow {
  id: string;
  city: string | null;
  governorate: string | null;
}

async function backfillTable(
  tableLabel: string,
  rows: readonly TextLocationRow[],
  governorates: readonly GovernorateRef[],
  wilayas: readonly WilayaRef[],
  apply: boolean,
  applyBatch: (batch: readonly { id: string; governorateId: number; wilayaId: number }[]) => Promise<void>,
): Promise<{ scanned: number; wouldChange: number; applied: number; unmatched: Map<string, number> }> {
  const updates: Array<{ id: string; governorateId: number; wilayaId: number }> = [];
  const unmatched = new Map<string, number>();

  for (const row of rows) {
    const match = matchWilayaFromText(row.city, row.governorate, governorates, wilayas);
    if (match.matched && match.governorateId !== undefined && match.wilayaId !== undefined) {
      updates.push({ id: row.id, governorateId: match.governorateId, wilayaId: match.wilayaId });
    } else if (match.unmatchedKey) {
      incrementCounter(unmatched, `${tableLabel}:${match.unmatchedKey}`);
    }
  }

  let applied = 0;
  if (apply && updates.length > 0) {
    applied = await runInBatches(updates, BACKFILL_BATCH_SIZE, applyBatch);
  }

  return { scanned: rows.length, wouldChange: updates.length, applied, unmatched };
}

async function main(): Promise<void> {
  assertDatabaseUrl();
  const apply = isApplyMode();
  const prisma = new PrismaClient();

  try {
    const [governorates, wilayas] = await Promise.all([
      prisma.governorate.findMany({ select: { id: true, nameAr: true, nameEn: true } }),
      prisma.wilaya.findMany({ select: { id: true, governorateId: true, nameAr: true, nameEn: true } }),
    ]);

    const allUnmatched = new Map<string, number>();
    let totalScanned = 0;
    let totalWouldChange = 0;
    let totalApplied = 0;

    const mergeResult = (res: { scanned: number; wouldChange: number; applied: number; unmatched: Map<string, number> }) => {
      totalScanned += res.scanned;
      totalWouldChange += res.wouldChange;
      totalApplied += res.applied;
      for (const [k, v] of res.unmatched.entries()) {
        allUnmatched.set(k, (allUnmatched.get(k) ?? 0) + v);
      }
    };

    // 1. listings
    const listingRows = await prisma.listing.findMany({
      where: { wilayaId: null, city: { not: null } },
      select: { id: true, city: true, governorate: true },
    });
    mergeResult(
      await backfillTable('listings', listingRows, governorates, wilayas, apply, async (batch) => {
        await prisma.$transaction(
          batch.map((item) =>
            prisma.listing.update({
              where: { id: item.id },
              data: { governorateId: item.governorateId, wilayaId: item.wilayaId },
            }),
          ),
        );
      }),
    );

    // 2. spare_parts
    const partRows = await prisma.sparePart.findMany({
      where: { wilayaId: null, city: { not: null } },
      select: { id: true, city: true, governorate: true },
    });
    mergeResult(
      await backfillTable('spare_parts', partRows, governorates, wilayas, apply, async (batch) => {
        await prisma.$transaction(
          batch.map((item) =>
            prisma.sparePart.update({
              where: { id: item.id },
              data: { governorateId: item.governorateId, wilayaId: item.wilayaId },
            }),
          ),
        );
      }),
    );

    // 3. equipment_listings
    const equipmentRows = await prisma.equipmentListing.findMany({
      where: { wilayaId: null, city: { not: null } },
      select: { id: true, city: true, governorate: true },
    });
    mergeResult(
      await backfillTable('equipment_listings', equipmentRows, governorates, wilayas, apply, async (batch) => {
        await prisma.$transaction(
          batch.map((item) =>
            prisma.equipmentListing.update({
              where: { id: item.id },
              data: { governorateId: item.governorateId, wilayaId: item.wilayaId },
            }),
          ),
        );
      }),
    );

    // 4. operator_listings: wilayaId is non-nullable Int in schema.prisma;
    // backfill governorateId from wilayaRef when governorateId is null.
    const operatorRows = await prisma.operatorListing.findMany({
      where: { governorateId: null },
      select: { id: true, wilayaRef: { select: { governorateId: true } } },
    });
    totalScanned += operatorRows.length;
    totalWouldChange += operatorRows.length;
    if (apply && operatorRows.length > 0) {
      totalApplied += await runInBatches(operatorRows, BACKFILL_BATCH_SIZE, async (batch) => {
        await prisma.$transaction(
          batch.map((item) =>
            prisma.operatorListing.update({
              where: { id: item.id },
              data: { governorateId: item.wilayaRef.governorateId },
            }),
          ),
        );
      });
    }

    // Note: car_services and bus_listings have no legacy text city/governorate columns in schema.prisma.

    printSummary({
      script: 'wilaya-ids',
      mode: apply ? 'apply' : 'dry-run',
      scanned: totalScanned,
      wouldChange: totalWouldChange,
      applied: totalApplied,
      unmatched: toSortedRecord(allUnmatched),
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
