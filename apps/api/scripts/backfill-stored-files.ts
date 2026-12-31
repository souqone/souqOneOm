import * as dotenv from 'dotenv';
dotenv.config();

import { PrismaClient } from '@prisma/client';
import { backfillStoredFiles } from '../src/stored-files/backfill-stored-files';

/**
 * Fills stored_files for files uploaded before it existed, and prints how it compares with the
 * reference scan. Read only unless run with --apply.
 *   npm run files:backfill
 *   npm run files:backfill -- --apply
 */
async function main(): Promise<void> {
  // Without it no Cloudinary URL reads as ours, and the report would say there is nothing to do.
  if (!process.env.CLOUDINARY_CLOUD_NAME) throw new Error('CLOUDINARY_CLOUD_NAME is not set');

  const prisma = new PrismaClient();
  try {
    const report = await backfillStoredFiles(prisma, { apply: process.argv.includes('--apply') });
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`Backfill failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
