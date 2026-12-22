import { BusType, FuelType, ItemCondition, ListingType, Transmission } from '@prisma/client';
import {
  QueryBoolean,
  QueryChoice,
  QueryChoices,
  QueryInt,
  QueryNumber,
  QueryText,
  QueryYear,
} from '../../common/dto/query-params';
import { DEAL_TYPE_BY_SECTION, DEAL_TYPE_INVALID_MESSAGE } from '../../common/options';

export const BUS_SORTS = ['newest', 'price_asc', 'price_desc', 'popular'] as const;

export class QueryBusListingsDto {
  @QueryText()
  search?: string;

  @QueryChoice(DEAL_TYPE_BY_SECTION.buses, DEAL_TYPE_INVALID_MESSAGE)
  dealType?: ListingType;

  @QueryBoolean()
  hasContract?: boolean;

  @QueryChoice(Object.values(BusType))
  busType?: BusType;

  @QueryText()
  make?: string;

  @QueryInt(1)
  governorateId?: number;

  @QueryInt(1)
  wilayaId?: number;

  @QueryNumber(0)
  minPrice?: number;

  @QueryNumber(0)
  maxPrice?: number;

  @QueryNumber(0)
  priceMin?: number;

  @QueryNumber(0)
  priceMax?: number;

  @QueryInt(0)
  minCapacity?: number;

  @QueryInt(0)
  maxCapacity?: number;

  @QueryInt(0)
  capacityMin?: number;

  @QueryInt(0)
  capacityMax?: number;

  @QueryChoice(BUS_SORTS)
  sort?: (typeof BUS_SORTS)[number];

  @QueryInt(1)
  page?: number;

  @QueryInt(1)
  limit?: number;

  @QueryText()
  userId?: string;

  @QueryBoolean()
  isPremium?: boolean;

  @QueryChoice(Object.values(ItemCondition))
  condition?: ItemCondition;

  @QueryChoice(Object.values(Transmission))
  transmission?: Transmission;

  @QueryChoices(Object.values(FuelType))
  fuelType?: FuelType[];

  @QueryYear()
  yearMin?: number;

  @QueryYear()
  yearMax?: number;
}
