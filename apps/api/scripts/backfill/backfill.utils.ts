export const BACKFILL_BATCH_SIZE = 500;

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

export async function runInBatches<T>(
  items: readonly T[],
  batchSize: number,
  runBatch: (batch: readonly T[]) => Promise<void>,
): Promise<number> {
  let processed = 0;
  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    await runBatch(batch);
    processed += batch.length;
  }
  return processed;
}
