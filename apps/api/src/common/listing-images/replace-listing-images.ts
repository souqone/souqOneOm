import type { Prisma } from '@prisma/client';
import type { ImageGuardSection } from '../validation/listing-images.guard';

/** The part of an image table this needs; the five tables differ only in the listing's column. */
interface ImageTable {
  findMany(args: { where: Record<string, string>; select: { url: true } }): Promise<{ url: string }[]>;
  deleteMany(args: { where: Record<string, string> }): Promise<unknown>;
  createMany(args: { data: object[] }): Promise<unknown>;
}

const IMAGE_TABLES = {
  cars: { model: 'listingImage', listingColumn: 'listingId' },
  buses: { model: 'busListingImage', listingColumn: 'busListingId' },
  equipment: { model: 'equipmentListingImage', listingColumn: 'equipmentListingId' },
  parts: { model: 'sparePartImage', listingColumn: 'sparePartId' },
  services: { model: 'carServiceImage', listingColumn: 'carServiceId' },
} as const satisfies Record<ImageGuardSection, { model: keyof Prisma.TransactionClient; listingColumn: string }>;

/**
 * Makes `urls`, in that order and the first one primary, the listing's photos. Runs in the
 * transaction that saves the listing, so both change or neither does. Returns the URLs that are no
 * longer listed: delete their files once the transaction has committed.
 */
export async function replaceListingImages(
  tx: Prisma.TransactionClient,
  section: ImageGuardSection,
  listingId: string,
  urls: readonly string[],
): Promise<string[]> {
  const { model, listingColumn } = IMAGE_TABLES[section];
  const table = tx[model] as unknown as ImageTable;
  const where = { [listingColumn]: listingId };

  const before = await table.findMany({ where, select: { url: true } });
  await table.deleteMany({ where });
  if (urls.length > 0) {
    await table.createMany({
      data: urls.map((url, order) => ({ ...where, url, order, isPrimary: order === 0 })),
    });
  }

  const kept = new Set(urls);
  return before.map((row) => row.url).filter((url) => !kept.has(url));
}
