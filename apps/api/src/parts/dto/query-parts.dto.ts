import { Transform } from 'class-transformer';
import { ListingType, PartCategory, PartCondition } from '@prisma/client';
import { QueryBoolean, QueryChoice, QueryInt, QueryNumber, QueryText } from '../../common/dto/query-params';
import { COMPATIBLE_VEHICLE_TYPES, DEAL_TYPE_BY_SECTION, DEAL_TYPE_INVALID_MESSAGE } from '../../common/options';

export const PART_SORT_FIELDS = ['createdAt', 'price', 'viewCount'] as const;
export const PART_SORT_ORDERS = ['asc', 'desc'] as const;

export class QueryPartsDto {
  @QueryText()
  search?: string;

  @QueryChoice(Object.values(PartCategory))
  partCategory?: PartCategory;

  @QueryChoice(DEAL_TYPE_BY_SECTION.parts, DEAL_TYPE_INVALID_MESSAGE)
  dealType?: ListingType;

  @QueryChoice(Object.values(PartCondition))
  condition?: PartCondition;

  @QueryText()
  make?: string;

  @QueryInt(1)
  governorateId?: number;

  @QueryInt(1)
  wilayaId?: number;

  @QueryText()
  partNumber?: string;

  @QueryBoolean()
  isOriginal?: boolean;

  @QueryNumber(0)
  minPrice?: number;

  @QueryNumber(0)
  maxPrice?: number;

  @QueryChoice(PART_SORT_FIELDS)
  sortBy?: (typeof PART_SORT_FIELDS)[number];

  /** The app sends the direction in capitals. */
  @Transform(({ value }) => (typeof value === 'string' ? value.toLowerCase() : value))
  @QueryChoice(PART_SORT_ORDERS)
  sortOrder?: (typeof PART_SORT_ORDERS)[number];

  @QueryInt(1)
  page?: number;

  @QueryInt(1)
  limit?: number;

  @QueryText()
  sellerId?: string;

  @QueryBoolean()
  hasWarranty?: boolean;

  @QueryChoice(COMPATIBLE_VEHICLE_TYPES)
  compatibleVehicleType?: string;
}
