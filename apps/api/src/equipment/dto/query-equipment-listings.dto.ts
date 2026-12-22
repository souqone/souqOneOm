import { IsOptional, IsString, IsEnum, IsIn, IsInt, IsNumber, Min, Max, IsPositive, IsArray } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { EquipmentType, ItemCondition, ListingType } from '@prisma/client';
import { DEAL_TYPE_BY_SECTION, DEAL_TYPE_INVALID_MESSAGE } from '../../common/options';

export class QueryEquipmentListingsDto {
  @IsOptional() @IsEnum(EquipmentType)
  equipmentType?: EquipmentType;

  @IsOptional() @IsIn(DEAL_TYPE_BY_SECTION.equipment, { message: DEAL_TYPE_INVALID_MESSAGE })
  dealType?: ListingType;

  @IsOptional() @Type(() => Number) @IsInt() @IsPositive()
  governorateId?: number;

  @IsOptional() @Type(() => Number) @IsInt() @IsPositive()
  wilayaId?: number;

  @IsOptional() @IsString()
  search?: string;

  @IsOptional() @IsString()
  sortBy?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  limit?: number;

  @IsOptional() @IsString()
  userId?: string;

  // ─── Rich filters ───────────────────────────────────────────────────────────

  /** Filter by item condition: NEW | USED | LIKE_NEW | GOOD | FAIR | POOR */
  @IsOptional() @IsEnum(ItemCondition)
  condition?: ItemCondition;

  /** Filter by multiple item conditions (comma-separated, e.g. USED,LIKE_NEW,GOOD,FAIR,POOR). */
  @IsOptional()
  @Transform(({ value }) => {
    if (value === undefined || value === null || value === '') return undefined;
    if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
    if (typeof value === 'string') return value.split(',').map((v) => v.trim()).filter(Boolean);
    return value;
  })
  @IsArray()
  @IsEnum(ItemCondition, { each: true })
  conditions?: ItemCondition[];

  /** Minimum price (inclusive). For sale listings: sale price; for rent: daily price. */
  @IsOptional() @Type(() => Number) @IsNumber()  @Min(0)
  minPrice?: number;

  /** Maximum price (inclusive). For sale listings: sale price; for rent: daily price. */
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0)
  maxPrice?: number;

  /** Filter by manufacturer / brand (case-insensitive exact match). */
  @IsOptional() @IsString()
  make?: string;

  /** Filter by model name (case-insensitive exact match). */
  @IsOptional() @IsString()
  model?: string;

  /** Earliest manufacture year (inclusive), e.g. 2015 */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1900) @Max(2100)
  yearMin?: number;

  /** Latest manufacture year (inclusive), e.g. 2023 */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1900) @Max(2100)
  yearMax?: number;

  /** Minimum hours used (inclusive). Only equipment at or above this value is returned. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  hoursUsedMin?: number;

  /** Maximum hours used (inclusive). Only equipment at or below this value is returned. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  hoursUsedMax?: number;
}
