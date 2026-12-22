import { BadRequestException, HttpStatus } from '@nestjs/common';
import { ListingStatus, ListingType } from '@prisma/client';
import type { ImageGuardSection } from '../validation/listing-images.guard';

export type OwnerStatusSection = ImageGuardSection;

interface OwnerTransitionRule {
  readonly from: ListingStatus;
  readonly to: ListingStatus;
  readonly sections: readonly OwnerStatusSection[];
  /** Omitted: every deal type, and sections that have none. */
  readonly dealTypes?: readonly ListingType[];
}

const ALL_SECTIONS: readonly OwnerStatusSection[] = ['cars', 'buses', 'equipment', 'parts', 'services'];

/**
 * The only source of owner status rules. A move that is not listed is refused, so an owner can
 * neither set SUSPENDED nor leave it, and SOLD is final. Admins use their own paths.
 */
const OWNER_TRANSITIONS: readonly OwnerTransitionRule[] = [
  { from: 'ACTIVE', to: 'ARCHIVED', sections: ALL_SECTIONS },
  { from: 'ARCHIVED', to: 'ACTIVE', sections: ALL_SECTIONS },
  { from: 'DRAFT', to: 'ACTIVE', sections: ['cars', 'buses', 'equipment'] },
  { from: 'ACTIVE', to: 'SOLD', sections: ['cars', 'buses', 'equipment', 'parts'], dealTypes: ['SALE'] },
  { from: 'ACTIVE', to: 'RENTED', sections: ['buses', 'equipment'], dealTypes: ['RENTAL'] },
  { from: 'RENTED', to: 'ACTIVE', sections: ['buses', 'equipment'], dealTypes: ['RENTAL'] },
];

export function assertOwnerTransition(
  section: OwnerStatusSection,
  from: ListingStatus,
  to: ListingStatus,
  dealType: ListingType | null,
): void {
  const allowed = OWNER_TRANSITIONS.some(
    (rule) =>
      rule.from === from &&
      rule.to === to &&
      rule.sections.includes(section) &&
      (!rule.dealTypes || (dealType !== null && rule.dealTypes.includes(dealType))),
  );
  if (allowed) return;
  throw new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'INVALID_STATUS_TRANSITION',
    message: `لا يمكنك تغيير حالة الإعلان من ${from} إلى ${to}`,
    error: 'Bad Request',
  });
}
