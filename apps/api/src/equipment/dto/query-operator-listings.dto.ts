import { IsOptional, IsString, IsEnum, IsInt, IsNumber, Min, IsPositive, IsIn, IsBoolean, MaxLength } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { EquipmentType, OperatorType } from '@prisma/client';
import { SEARCH_QUERY_MAX_LENGTH } from '../../search/dto/search-query.dto';

export class QueryOperatorListingsDto {
  @IsOptional() @IsEnum(OperatorType)
  operatorType?: OperatorType;

  @IsOptional() @IsEnum(EquipmentType)
  equipmentType?: EquipmentType;

  @IsOptional()
  @IsBoolean()
  @Transform(({ value }) => value === 'true' || value === true)
  isPriceNegotiable?: boolean;

  @IsOptional()
  @IsBoolean()
  @Transform(({ value }) => value === 'true' || value === true)
  availableNow?: boolean;

  @IsOptional() @Type(() => Number) @IsInt() @IsPositive()
  governorateId?: number;

  @IsOptional() @Type(() => Number) @IsInt() @IsPositive()
  wilayaId?: number;

  @IsOptional() @IsString() @MaxLength(SEARCH_QUERY_MAX_LENGTH)
  search?: string;

  @IsOptional()
  @IsIn(['createdAt', 'dailyRate', 'hourlyRate', 'experienceYears', 'viewCount'])
  sortBy?: string;

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc';

  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  limit?: number;

  @IsOptional() @IsString()
  userId?: string;

  // ─── Rate & Experience Filters ───────────────────────────────────────────────

  @IsOptional() @Type(() => Number) @IsNumber() @Min(0)
  minDailyRate?: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(0)
  maxDailyRate?: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(0)
  minHourlyRate?: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(0)
  maxHourlyRate?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  minExperienceYears?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  maxExperienceYears?: number;
}
