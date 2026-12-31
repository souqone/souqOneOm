import type { PrismaClient } from '@prisma/client';
import { FILE_REFERENCE_SOURCES } from './file-references';
import { parseStoredFile } from './stored-file';

/** An empty search text is contained in every stored URL, so it reads every row that has one. */
const EVERY_URL = [''];
const WRITE_BATCH = 1000;

export interface BackfillReport {
  /** Files of our storage that some row points at. */
  referenced: number;
  /** Recorded already, under an account that uses the file. */
  matching: number;
  /** Used by one account and not recorded. */
  missing: number;
  /** Rows added by this run; stays 0 without `apply`. */
  written: number;
  /** Used by more than one account: someone has to say whose each one is. */
  shared: { storageKey: string; userIds: string[] }[];
  /** Recorded under an account that does not use the file. */
  conflicting: { storageKey: string; recordedOwnerId: string; userIds: string[] }[];
}

interface OwnedFile {
  storageKey: string;
  ownerId: string;
}

/** The accounts the reference scan finds for each file of our storage. */
async function scanOwners(prisma: PrismaClient): Promise<Map<string, Set<string>>> {
  const references = await Promise.all(
    FILE_REFERENCE_SOURCES.map((source) => source.find(prisma, EVERY_URL)),
  );
  const owners = new Map<string, Set<string>>();
  for (const { url, ownerId } of references.flat()) {
    const file = url === null ? null : parseStoredFile(url);
    if (!file) continue;
    owners.set(file.storageKey, (owners.get(file.storageKey) ?? new Set()).add(ownerId));
  }
  return owners;
}

async function recordedOwners(prisma: PrismaClient): Promise<Map<string, string>> {
  const rows = await prisma.storedFile.findMany({ select: { storageKey: true, ownerId: true } });
  return new Map(rows.map((row) => [row.storageKey, row.ownerId]));
}

/** Sorts every referenced file by how the table and the scan agree about it. */
function compare(scanned: Map<string, Set<string>>, recorded: Map<string, string>) {
  const report: BackfillReport = {
    referenced: scanned.size,
    matching: 0,
    missing: 0,
    written: 0,
    shared: [],
    conflicting: [],
  };
  const unrecorded: OwnedFile[] = [];

  for (const [storageKey, owners] of scanned) {
    const userIds = [...owners].sort();
    const recordedOwnerId = recorded.get(storageKey);
    if (recordedOwnerId !== undefined && !owners.has(recordedOwnerId)) {
      report.conflicting.push({ storageKey, recordedOwnerId, userIds });
    } else if (userIds.length > 1) {
      report.shared.push({ storageKey, userIds });
    } else if (recordedOwnerId !== undefined) {
      report.matching += 1;
    } else {
      unrecorded.push({ storageKey, ownerId: userIds[0] });
    }
  }
  report.missing = unrecorded.length;
  return { report, unrecorded };
}

async function record(prisma: PrismaClient, files: OwnedFile[]): Promise<number> {
  let written = 0;
  for (let start = 0; start < files.length; start += WRITE_BATCH) {
    // An upload can record the same file while this runs; its own row wins.
    const batch = await prisma.storedFile.createMany({
      data: files.slice(start, start + WRITE_BATCH),
      skipDuplicates: true,
    });
    written += batch.count;
  }
  return written;
}

/**
 * Compares the stored_files table with what the reference scan says, and with `apply` writes the
 * rows that are missing. A file two accounts use is reported and never given to either.
 * The table can replace the scan once a run shows no `missing`, `shared` or `conflicting`.
 */
export async function backfillStoredFiles(
  prisma: PrismaClient,
  { apply }: { apply: boolean },
): Promise<BackfillReport> {
  const { report, unrecorded } = compare(await scanOwners(prisma), await recordedOwners(prisma));
  if (apply) report.written = await record(prisma, unrecorded);
  return report;
}
