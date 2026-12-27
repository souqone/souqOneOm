import { EquipmentType, ItemCondition, ListingType } from '@prisma/client';
import {
  QueryChoice,
  QueryChoices,
  QueryInt,
  QueryNumber,
  QueryText,
  QueryYear,
} from '../../common/dto/query-params';
import { DEAL_TYPE_BY_SECTION, DEAL_TYPE_INVALID_MESSAGE } from '../../common/options';

export const EQUIPMENT_SORTS = ['price_asc', 'price_desc', 'year_desc', 'views_desc'] as const;

export class QueryEquipmentListingsDto {
  @QueryChoice(Object.values(EquipmentType))
  equipmentType?: EquipmentType;

  @QueryChoice(DEAL_TYPE_BY_SECTION.equipment, DEAL_TYPE_INVALID_MESSAGE)
  dealType?: ListingType;

  @QueryInt(1)
  governorateId?: number;

  @QueryInt(1)
  wilayaId?: number;

  @QueryText()
  search?: string;

  /** Newest first when it is left out. */
  @QueryChoice(EQUIPMENT_SORTS)
  sortBy?: (typeof EQUIPMENT_SORTS)[number];

  @QueryInt(1)
  page?: number;

  @QueryInt(1)
  limit?: number;

  @QueryText()
  userId?: string;

  @QueryChoice(Object.values(ItemCondition))
  condition?: ItemCondition;

  @QueryChoices(Object.values(ItemCondition))
  conditions?: ItemCondition[];

  /** The price the card writes: a rental's daily or monthly rent, a wanted ad's budget. */
  @QueryNumber(0)
  minPrice?: number;

  @QueryNumber(0)
  maxPrice?: number;

  @QueryText()
  make?: string;

  @QueryText()
  model?: string;

  @QueryYear()
  yearMin?: number;

  @QueryYear()
  yearMax?: number;

  @QueryInt(0)
  hoursUsedMin?: number;

  @QueryInt(0)
  hoursUsedMax?: number;
}
