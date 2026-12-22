import { EquipmentType, OperatorType } from '@prisma/client';
import { QueryBoolean, QueryChoice, QueryInt, QueryNumber, QueryText } from '../../common/dto/query-params';

export const OPERATOR_SORT_FIELDS = ['createdAt', 'dailyRate', 'hourlyRate', 'experienceYears', 'viewCount'] as const;
export const OPERATOR_SORT_ORDERS = ['asc', 'desc'] as const;

export class QueryOperatorListingsDto {
  @QueryChoice(Object.values(OperatorType))
  operatorType?: OperatorType;

  @QueryChoice(Object.values(EquipmentType))
  equipmentType?: EquipmentType;

  @QueryBoolean()
  isPriceNegotiable?: boolean;

  @QueryBoolean()
  availableNow?: boolean;

  @QueryInt(1)
  governorateId?: number;

  @QueryInt(1)
  wilayaId?: number;

  @QueryText()
  search?: string;

  @QueryChoice(OPERATOR_SORT_FIELDS)
  sortBy?: (typeof OPERATOR_SORT_FIELDS)[number];

  @QueryChoice(OPERATOR_SORT_ORDERS)
  sortOrder?: (typeof OPERATOR_SORT_ORDERS)[number];

  @QueryInt(1)
  page?: number;

  @QueryInt(1)
  limit?: number;

  @QueryText()
  userId?: string;

  @QueryNumber(0)
  minDailyRate?: number;

  @QueryNumber(0)
  maxDailyRate?: number;

  @QueryNumber(0)
  minHourlyRate?: number;

  @QueryNumber(0)
  maxHourlyRate?: number;

  @QueryInt(0)
  minExperienceYears?: number;

  @QueryInt(0)
  maxExperienceYears?: number;
}
