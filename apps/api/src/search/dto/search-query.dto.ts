import { IsOptional, IsString, IsInt, IsIn, IsNumber, IsBoolean, Min, Max, MaxLength } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ListingType } from '@prisma/client';
import { SEARCHABLE_INDEXES, SearchableIndex } from '../search-visibility';

/** Max length of the free-text search query. */
export const SEARCH_QUERY_MAX_LENGTH = 200;

/** Union of ItemCondition and PartCondition enum values (prisma/schema.prisma). */
export const SEARCH_CONDITION_VALUES = ['NEW', 'USED', 'LIKE_NEW', 'GOOD', 'FAIR', 'POOR', 'REFURBISHED'] as const;

/** view=sections: "all" returned as one section per vertical (D-452). Without it the legacy flat shape is kept. */
export const SEARCH_VIEW_SECTIONS = 'sections';
export const SEARCH_VIEWS = [SEARCH_VIEW_SECTIONS] as const;

export class SearchQueryDto {
  /** Search query text */
  @IsOptional()
  @IsString()
  @MaxLength(SEARCH_QUERY_MAX_LENGTH)
  q?: string;

  /** Filter by entity type (searchable verticals only: jobs are hidden). */
  @IsOptional()
  @IsIn(SEARCHABLE_INDEXES)
  entityType?: SearchableIndex;

  /** Response shape for "all": sections (one per vertical). Ignored when entityType is set. */
  @IsOptional()
  @IsIn(SEARCH_VIEWS)
  view?: (typeof SEARCH_VIEWS)[number];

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

  /** Deal type filter (SALE / RENTAL / WANTED) */
  @IsOptional()
  @IsIn(Object.values(ListingType))
  dealType?: ListingType;

  /** Only operators who are available for work (operators index). */
  @IsOptional()
  @IsBoolean()
  @Transform(({ value }) => value === 'true' || value === true)
  availableNow?: boolean;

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

  /** Results per page (legacy default 20). With view=sections: per-section limit, default 6, capped at 20. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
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
