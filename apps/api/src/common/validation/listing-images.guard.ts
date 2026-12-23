import { Prisma } from '@prisma/client';
import { throwFieldValidationError } from './field-error.helper';

export type ImageGuardSection = 'cars' | 'buses' | 'equipment' | 'parts' | 'services';

export const ACTIVE_REQUIRES_IMAGE_MESSAGE = 'أضف صورة واحدة على الأقل قبل نشر الإعلان';
export const CREATE_REQUIRES_IMAGE_MESSAGE = 'يجب إضافة صورة واحدة على الأقل';
export const LAST_IMAGE_REQUIRED_MESSAGE = 'لا يمكن حذف آخر صورة لإعلان نشط';

/**
 * Sections where WANTED listings may have 0 images (buyers may optionally add reference photos).
 */
export const SECTIONS_WITH_OPTIONAL_WANTED_IMAGES: ReadonlySet<ImageGuardSection> =
  new Set<ImageGuardSection>(['cars', 'equipment', 'parts']);

export function areImagesOptional(
  section: ImageGuardSection,
  dealType?: string | null,
): boolean {
  return dealType === 'WANTED' && SECTIONS_WITH_OPTIONAL_WANTED_IMAGES.has(section);
}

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

export function assertListingHasImagesForCreate(
  section: ImageGuardSection,
  images?: readonly string[] | null,
  dealType?: string | null,
): void {
  if (areImagesOptional(section, dealType)) {
    return;
  }
  if (!images || images.length === 0) {
    throwFieldValidationError('images', 'REQUIRED', CREATE_REQUIRES_IMAGE_MESSAGE);
  }
}

/**
 * Ensures any listing transitioning to ACTIVE (or changing dealType while ACTIVE)
 * has at least one image row unless WANTED images are optional for that section.
 */
export function assertListingHasImagesForActive(
  section: ImageGuardSection,
  imageCount: number,
  dealType?: string | null,
): void {
  if (areImagesOptional(section, dealType)) {
    return;
  }
  if (imageCount < 1) {
    throwFieldValidationError('images', 'REQUIRED', ACTIVE_REQUIRES_IMAGE_MESSAGE);
  }
}

export function assertCanDeleteActiveImage(
  section: ImageGuardSection,
  status: string,
  imageCountBeforeDelete: number,
  dealType?: string | null,
): void {
  if (status !== 'ACTIVE' || areImagesOptional(section, dealType)) {
    return;
  }
  if (imageCountBeforeDelete <= 1) {
    throwFieldValidationError('images', 'REQUIRED', LAST_IMAGE_REQUIRED_MESSAGE);
  }
}
