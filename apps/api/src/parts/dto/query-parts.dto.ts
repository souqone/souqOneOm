import { IsOptional, IsString, IsEnum, IsNumberString, IsBooleanString, IsIn, IsBoolean, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { ListingType, PartCategory, PartCondition } from '@prisma/client';
import { SEARCH_QUERY_MAX_LENGTH } from '../../search/dto/search-query.dto';
import { DEAL_TYPE_BY_SECTION, DEAL_TYPE_INVALID_MESSAGE } from '../../common/options';

export class QueryPartsDto {
  @IsOptional()
  @IsString()
  @MaxLength(SEARCH_QUERY_MAX_LENGTH)
  search?: string;

  @IsOptional()
  @IsEnum(PartCategory)
  partCategory?: PartCategory;

  @IsOptional()
  @IsIn(DEAL_TYPE_BY_SECTION.parts, { message: DEAL_TYPE_INVALID_MESSAGE })
  dealType?: ListingType;

  @IsOptional()
  @IsEnum(PartCondition)
  condition?: PartCondition;

  @IsOptional()
  @IsString()
  make?: string;

  @IsOptional()
  @IsNumberString()
  governorateId?: string;

  @IsOptional()
  @IsNumberString()
  wilayaId?: string;

  @IsOptional()
  @IsString()
  partNumber?: string;

  @IsOptional()
  @IsBooleanString()
  isOriginal?: string;

  @IsOptional()
  @IsNumberString()
  minPrice?: string;

  @IsOptional()
  @IsNumberString()
  maxPrice?: string;

  @IsOptional()
  @IsString()
  sortBy?: string;

  @IsOptional()
  @IsString()
  sortOrder?: string;

  @IsOptional()
  @IsNumberString()
  page?: string;

  @IsOptional()
  @IsNumberString()
  limit?: string;

  @IsOptional()
  @IsString()
  sellerId?: string;

  @IsOptional()
  @IsBoolean()
  @Transform(({ value }) => value === 'true' || value === true)
  hasWarranty?: boolean;

  @IsOptional()
  @IsString()
  @IsIn(['CAR', 'BUS', 'EQUIPMENT'])
  compatibleVehicleType?: string;
}
