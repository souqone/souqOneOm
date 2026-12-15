import { PrismaClient } from '@prisma/client';
import {
  BACKFILL_PAGE_SIZE,
  assertDatabaseUrl,
  forEachCursorPage,
  incrementCounter,
  isApplyMode,
  normalizeArabicText,
  printSummary,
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

async function backfillTablePaged(
  tableLabel: string,
  fetchPage: (cursorId: string | undefined, take: number) => Promise<readonly TextLocationRow[]>,
  governorates: readonly GovernorateRef[],
  wilayas: readonly WilayaRef[],
  apply: boolean,
  applyPage: (updates: readonly { id: string; governorateId: number; wilayaId: number }[]) => Promise<void>,
): Promise<{ scanned: number; wouldChange: number; applied: number; unmatched: Map<string, number> }> {
  let wouldChange = 0;
  let applied = 0;
  const unmatched = new Map<string, number>();

  const scanned = await forEachCursorPage(
    fetchPage,
    async (page) => {
      const updates: Array<{ id: string; governorateId: number; wilayaId: number }> = [];
      for (const row of page) {
        const match = matchWilayaFromText(row.city, row.governorate, governorates, wilayas);
        if (match.matched && match.governorateId !== undefined && match.wilayaId !== undefined) {
          wouldChange += 1;
          updates.push({ id: row.id, governorateId: match.governorateId, wilayaId: match.wilayaId });
        } else if (match.unmatchedKey) {
          incrementCounter(unmatched, `${tableLabel}:${match.unmatchedKey}`);
        }
      }

      if (apply && updates.length > 0) {
        await applyPage(updates);
        applied += updates.length;
      }
    },
    BACKFILL_PAGE_SIZE,
  );

  return { scanned, wouldChange, applied, unmatched };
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
    mergeResult(
      await backfillTablePaged(
        'listings',
        (cursorId, take) =>
          prisma.listing.findMany({
            where: { wilayaId: null, city: { not: null } },
            select: { id: true, city: true, governorate: true },
            orderBy: { id: 'asc' },
            take,
            ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
          }),
        governorates,
        wilayas,
        apply,
        async (updates) => {
          await prisma.$transaction(
            updates.map((item) =>
              prisma.listing.update({
                where: { id: item.id },
                data: { governorateId: item.governorateId, wilayaId: item.wilayaId },
              }),
            ),
          );
        },
      ),
    );

    // 2. spare_parts
    mergeResult(
      await backfillTablePaged(
        'spare_parts',
        (cursorId, take) =>
          prisma.sparePart.findMany({
            where: { wilayaId: null, city: { not: null } },
            select: { id: true, city: true, governorate: true },
            orderBy: { id: 'asc' },
            take,
            ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
          }),
        governorates,
        wilayas,
        apply,
        async (updates) => {
          await prisma.$transaction(
            updates.map((item) =>
              prisma.sparePart.update({
                where: { id: item.id },
                data: { governorateId: item.governorateId, wilayaId: item.wilayaId },
              }),
            ),
          );
        },
      ),
    );

    // 3. equipment_listings
    mergeResult(
      await backfillTablePaged(
        'equipment_listings',
        (cursorId, take) =>
          prisma.equipmentListing.findMany({
            where: { wilayaId: null, city: { not: null } },
            select: { id: true, city: true, governorate: true },
            orderBy: { id: 'asc' },
            take,
            ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
          }),
        governorates,
        wilayas,
        apply,
        async (updates) => {
          await prisma.$transaction(
            updates.map((item) =>
              prisma.equipmentListing.update({
                where: { id: item.id },
                data: { governorateId: item.governorateId, wilayaId: item.wilayaId },
              }),
            ),
          );
        },
      ),
    );

    // 4. operator_listings: wilayaId is non-nullable Int in schema.prisma;
    // backfill governorateId from wilayaRef when governorateId is null.
    const operatorScanned = await forEachCursorPage(
      (cursorId, take) =>
        prisma.operatorListing.findMany({
          where: { governorateId: null },
          select: { id: true, wilayaRef: { select: { governorateId: true } } },
          orderBy: { id: 'asc' },
          take,
          ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
        }),
      async (page) => {
        totalWouldChange += page.length;
        if (apply) {
          await prisma.$transaction(
            page.map((item) =>
              prisma.operatorListing.update({
                where: { id: item.id },
                data: { governorateId: item.wilayaRef.governorateId },
              }),
            ),
          );
          totalApplied += page.length;
        }
      },
      BACKFILL_PAGE_SIZE,
    );
    totalScanned += operatorScanned;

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
