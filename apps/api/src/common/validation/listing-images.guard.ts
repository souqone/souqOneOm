import { throwFieldValidationError } from './field-error.helper';

export type ImageGuardSection = 'cars' | 'buses' | 'equipment' | 'parts' | 'services';

export const ACTIVE_REQUIRES_IMAGE_MESSAGE = 'أضف صورة واحدة على الأقل قبل نشر الإعلان';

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
