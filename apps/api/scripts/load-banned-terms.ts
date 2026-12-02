import * as fs from 'fs';
import * as path from 'path';
import { BannedTermSeverity, PrismaClient } from '@prisma/client';
import { normalizeArabicText } from '../src/common/utils/normalize-arabic-text.util';

/**
 * Loads banned terms from a private local text file outside git into `banned_terms`.
 *
 * File format (one entry per line):
 *   <term>           -> severity = BLOCK (default)
 *   <term>,flag      -> severity = FLAG
 *   <term>,block     -> severity = BLOCK
 * Blank lines and lines starting with `#` are ignored.
 *
 * Security rule: NEVER prints any term to stdout or stderr; prints COUNTS only.
 */
async function main(): Promise<void> {
  const fileArg = process.argv[2];
  if (!fileArg) {
    process.stderr.write('Usage: npm run moderation:load-terms -- <path-to-private-terms-file>\n');
    process.exit(1);
  }

  const resolvedPath = path.resolve(process.cwd(), fileArg);
  if (!fs.existsSync(resolvedPath)) {
    process.stderr.write('Error: input file does not exist.\n');
    process.exit(1);
  }

  const raw = fs.readFileSync(resolvedPath, 'utf8');
  const lines = raw.split(/\r?\n/);

  let totalLines = 0;
  let skipped = 0;
  let created = 0;
  let updated = 0;

  const prisma = new PrismaClient();
  try {
    for (const line of lines) {
      totalLines += 1;
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) {
        skipped += 1;
        continue;
      }

      let rawTerm = trimmed;
      let severity: BannedTermSeverity = BannedTermSeverity.BLOCK;

      const commaIdx = trimmed.lastIndexOf(',');
      if (commaIdx > 0) {
        const suffix = trimmed.slice(commaIdx + 1).trim().toLowerCase();
        if (suffix === 'flag') {
          severity = BannedTermSeverity.FLAG;
          rawTerm = trimmed.slice(0, commaIdx).trim();
        } else if (suffix === 'block') {
          severity = BannedTermSeverity.BLOCK;
          rawTerm = trimmed.slice(0, commaIdx).trim();
        }
      }

      const normalized = normalizeArabicText(rawTerm);
      if (!normalized) {
        skipped += 1;
        continue;
      }

      const existing = await prisma.bannedTerm.findUnique({
        where: { normalized },
        select: { id: true },
      });

      if (existing) {
        await prisma.bannedTerm.update({
          where: { id: existing.id },
          data: { term: rawTerm, severity },
        });
        updated += 1;
      } else {
        await prisma.bannedTerm.create({
          data: { term: rawTerm, normalized, severity },
        });
        created += 1;
      }
    }
  } finally {
    await prisma.$disconnect();
  }

  const summary = {
    totalLines,
    processed: created + updated,
    created,
    updated,
    skipped,
  };
  process.stdout.write(`${JSON.stringify(summary)}\n`);
}

main().catch((err: unknown) => {
  const code = err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : 'ERR';
  process.stderr.write(`Failed to load banned terms (code=${code})\n`);
  process.exit(1);
});
