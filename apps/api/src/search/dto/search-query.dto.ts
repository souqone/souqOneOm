import { IsOptional, IsString, IsInt, IsIn, IsNumber, Min, Max, MaxLength } from 'class-validator';

/** Max length of the free-text search query. */
export const SEARCH_QUERY_MAX_LENGTH = 200;

/** Union of ItemCondition and PartCondition enum values (prisma/schema.prisma). */
export const SEARCH_CONDITION_VALUES = ['NEW', 'USED', 'LIKE_NEW', 'GOOD', 'FAIR', 'POOR', 'REFURBISHED'] as const;
import { Type } from 'class-transformer';

export class SearchQueryDto {
  /** Search query text */
  @IsOptional()
  @IsString()
  @MaxLength(SEARCH_QUERY_MAX_LENGTH)
  q?: string;

  /** Filter by entity type */
  @IsOptional()
  @IsIn(['listings', 'parts', 'services', 'jobs', 'buses', 'equipment', 'operators'])
  entityType?: string;

  /** Minimum price filter */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  minPrice?: number;

  /** Maximum price filter */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  maxPrice?: number;

  /** Category / type filter (e.g. partCategory, serviceType) */
  @IsOptional()
  @IsString()
  category?: string;

  /** Governorate filter */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  governorateId?: number;

  /** Wilaya filter */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  wilayaId?: number;

  /** Make filter (for listings/parts) */
  @IsOptional()
  @IsString()
  make?: string;

  /** Condition filter (for listings/parts) */
  @IsOptional()
  @IsIn(SEARCH_CONDITION_VALUES)
  condition?: string;

  /** Listing type filter (SALE / RENTAL) */
  @IsOptional()
  @IsIn(['SALE', 'RENTAL'])
  listingType?: string;

  /** Sort: price:asc, price:desc, newest, createdAt:desc */
  @IsOptional()
  @IsIn(['price:asc', 'price:desc', 'newest', 'createdAt:desc'])
  sortBy?: string = 'newest';

  /** Page number (1-indexed) */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  /** Results per page */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 20;
}

export class AutocompleteQueryDto {
  /** Search query text */
  @IsString()
  q!: string;

  /** Max suggestions to return */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  limit?: number = 8;
}
