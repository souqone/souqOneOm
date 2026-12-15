export const BACKFILL_PAGE_SIZE = 500;

export interface BackfillSummary {
  script: string;
  mode: 'dry-run' | 'apply';
  scanned: number;
  wouldChange: number;
  applied: number;
  unmatched: Record<string, number>;
}

export function isApplyMode(argv: readonly string[] = process.argv): boolean {
  return argv.includes('--apply');
}

export function assertDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url || !url.trim()) {
    throw new Error('DATABASE_URL environment variable is required.');
  }
  return url;
}

export function incrementCounter(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

export function toSortedRecord(map: Map<string, number>): Record<string, number> {
  return Object.fromEntries([...map.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

export function printSummary(summary: BackfillSummary): void {
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}

export function normalizeArabicText(value: string): string {
  return value
    .trim()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Iterates through a table in keyset-paginated slices ordered by `id` asc,
 * never holding more than one page (default 500 rows) in memory at a time.
 */
export async function forEachCursorPage<T extends { id: string }>(
  fetchPage: (cursorId: string | undefined, take: number) => Promise<readonly T[]>,
  onPage: (rows: readonly T[]) => Promise<void>,
  pageSize: number = BACKFILL_PAGE_SIZE,
): Promise<number> {
  let cursorId: string | undefined;
  let totalScanned = 0;

  while (true) {
    const page = await fetchPage(cursorId, pageSize);
    if (page.length === 0) break;

    await onPage(page);
    totalScanned += page.length;
    cursorId = page[page.length - 1].id;

    if (page.length < pageSize) break;
  }

  return totalScanned;
}
