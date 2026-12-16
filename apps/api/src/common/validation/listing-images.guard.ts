import { Prisma } from '@prisma/client';
import { throwFieldValidationError } from './field-error.helper';

export type ImageGuardSection = 'cars' | 'buses' | 'equipment' | 'parts' | 'services';

export const ACTIVE_REQUIRES_IMAGE_MESSAGE = 'أضف صورة واحدة على الأقل قبل نشر الإعلان';

/**
 * Acquires a row-level FOR UPDATE lock on the parent listing row inside an active
 * Prisma transaction so concurrent image deletes and status-to-ACTIVE writes serialize.
 * Uses only static table names and tagged template parameters (no string concatenation).
 */
export async function lockListingRow(
  tx: Prisma.TransactionClient,
  section: ImageGuardSection,
  id: string,
): Promise<void> {
  switch (section) {
    case 'cars':
      await tx.$executeRaw`SELECT id FROM "listings" WHERE id = ${id} FOR UPDATE`;
      return;
    case 'buses':
      await tx.$executeRaw`SELECT id FROM "bus_listings" WHERE id = ${id} FOR UPDATE`;
      return;
    case 'equipment':
      await tx.$executeRaw`SELECT id FROM "equipment_listings" WHERE id = ${id} FOR UPDATE`;
      return;
    case 'parts':
      await tx.$executeRaw`SELECT id FROM "spare_parts" WHERE id = ${id} FOR UPDATE`;
      return;
    case 'services':
      await tx.$executeRaw`SELECT id FROM "car_services" WHERE id = ${id} FOR UPDATE`;
      return;
  }
}

/**
 * Ensures any listing transitioning to ACTIVE has at least one image row
 * (cars and equipment WANTED listings are exempt, matching create rules).
 */
export function assertListingHasImagesForActive(
  section: ImageGuardSection,
  imageCount: number,
  dealType?: string | null,
): void {
  if ((section === 'cars' || section === 'equipment') && dealType === 'WANTED') {
    return;
  }
  if (imageCount < 1) {
    throwFieldValidationError('images', 'REQUIRED', ACTIVE_REQUIRES_IMAGE_MESSAGE);
  }
}
