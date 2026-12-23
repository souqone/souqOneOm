import { BadRequestException, HttpStatus } from '@nestjs/common';
import { ListingType } from '@prisma/client';

export type DealTypeSection = 'cars' | 'buses' | 'equipment' | 'parts';

export const DEAL_TYPE_BY_SECTION: Record<DealTypeSection, readonly ListingType[]> = {
  cars: ['SALE', 'RENTAL', 'WANTED'],
  buses: ['SALE', 'RENTAL'],
  equipment: ['SALE', 'RENTAL', 'WANTED'],
  parts: ['SALE', 'WANTED'],
};

export const DEAL_TYPE_INVALID_MESSAGE = 'نوع الإعلان غير صالح لهذا القسم';
export const BUS_CONTRACT_INVALID_MESSAGE = 'عقد التشغيل متاح لإعلانات البيع فقط';

export function isSectionDealTypeAllowed(section: DealTypeSection, value: unknown): value is ListingType {
  if (typeof value !== 'string') return false;
  return (DEAL_TYPE_BY_SECTION[section] as readonly string[]).includes(value);
}

export function assertSectionDealType(section: DealTypeSection, value: unknown): void {
  if (value === undefined) return;
  if (!isSectionDealTypeAllowed(section, value)) {
    throw new BadRequestException({
      statusCode: HttpStatus.BAD_REQUEST,
      message: [DEAL_TYPE_INVALID_MESSAGE],
      error: 'Bad Request',
      fieldErrors: [{ field: 'dealType', code: 'INVALID_CHOICE' }],
    });
  }
}

export function assertBusContractAllowed(
  dealType: ListingType | string,
  hasContract: boolean | undefined,
): void {
  if (hasContract === true && dealType !== 'SALE') {
    throw new BadRequestException({
      statusCode: HttpStatus.BAD_REQUEST,
      message: [BUS_CONTRACT_INVALID_MESSAGE],
      error: 'Bad Request',
      fieldErrors: [{ field: 'hasContract', code: 'INVALID_CHOICE' }],
    });
  }
}
