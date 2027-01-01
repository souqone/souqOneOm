import { ListingStatus, ListingType } from '@prisma/client';
import { DEAL_TYPE_BY_SECTION, DEAL_TYPE_INVALID_MESSAGE } from '../options/deal-type.options';
import { PaginationQueryDto } from './pagination-query.dto';
import { QueryChoice, QueryInt } from './query-params';

const STATUS_INVALID_MESSAGE = 'حالة الإعلان غير صالحة';
const STATUSES = Object.values(ListingStatus);

/** The filters of "my listings": an owner sees every status. */
export class MyListingsQueryDto extends PaginationQueryDto {
  @QueryChoice(STATUSES, STATUS_INVALID_MESSAGE)
  status?: ListingStatus;
}

export class MyBusesQueryDto extends MyListingsQueryDto {
  @QueryChoice(DEAL_TYPE_BY_SECTION.buses, DEAL_TYPE_INVALID_MESSAGE)
  dealType?: ListingType;
}

export class MyEquipmentQueryDto extends MyListingsQueryDto {
  @QueryChoice(DEAL_TYPE_BY_SECTION.equipment, DEAL_TYPE_INVALID_MESSAGE)
  dealType?: ListingType;
}

/** No default page or limit: installed apps send neither and read every part as a plain array. */
export class MyPartsQueryDto {
  @QueryInt(1)
  page?: number;

  @QueryInt(1, 50)
  limit?: number;

  @QueryChoice(STATUSES, STATUS_INVALID_MESSAGE)
  status?: ListingStatus;

  @QueryChoice(DEAL_TYPE_BY_SECTION.parts, DEAL_TYPE_INVALID_MESSAGE)
  dealType?: ListingType;
}

export interface MyListingsFilter {
  status?: ListingStatus;
  dealType?: ListingType;
}

/** The where clause a filter adds; a filter that was not sent adds nothing. */
export function myListingsFilterWhere({ status, dealType }: MyListingsFilter): MyListingsFilter {
  return { ...(status && { status }), ...(dealType && { dealType }) };
}
