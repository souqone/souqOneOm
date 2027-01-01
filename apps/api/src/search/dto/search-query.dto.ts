import { IsString, MaxLength } from 'class-validator';
import { ListingType } from '@prisma/client';
import {
  QueryBoolean,
  QueryChoice,
  QueryInt,
  QueryNumber,
  QueryText,
} from '../../common/dto/query-params';
import { SEARCHABLE_INDEXES, SearchableIndex } from '../search-visibility';

/** Max length of the free-text search query. */
export const SEARCH_QUERY_MAX_LENGTH = 200;

/** Union of ItemCondition and PartCondition enum values (prisma/schema.prisma). */
export const SEARCH_CONDITION_VALUES = ['NEW', 'USED', 'LIKE_NEW', 'GOOD', 'FAIR', 'POOR', 'REFURBISHED'] as const;

/** view=sections: "all" returned as one section per vertical (D-452). Without it the legacy flat shape is kept. */
export const SEARCH_VIEW_SECTIONS = 'sections';
const SEARCH_VIEWS = [SEARCH_VIEW_SECTIONS] as const;

export class SearchQueryDto {
  /** Search query text */
  @QueryText()
  @MaxLength(SEARCH_QUERY_MAX_LENGTH)
  q?: string;

  /** Filter by entity type (searchable verticals only: jobs are hidden). */
  @QueryChoice(SEARCHABLE_INDEXES)
  entityType?: SearchableIndex;

  /** Response shape for "all": sections (one per vertical). Ignored when entityType is set. */
  @QueryChoice(SEARCH_VIEWS)
  view?: (typeof SEARCH_VIEWS)[number];

  @QueryNumber(0)
  minPrice?: number;

  @QueryNumber(0)
  maxPrice?: number;

  /** Category / type filter (e.g. partCategory, serviceType) */
  @QueryText()
  category?: string;

  @QueryInt(1)
  governorateId?: number;

  @QueryInt(1)
  wilayaId?: number;

  /** Make filter (for listings/parts) */
  @QueryText()
  make?: string;

  /** Condition filter (for listings/parts) */
  @QueryChoice(SEARCH_CONDITION_VALUES)
  condition?: string;

  /** Deal type filter (SALE / RENTAL / WANTED) */
  @QueryChoice(Object.values(ListingType))
  dealType?: ListingType;

  /** Only operators who are available for work (operators index). */
  @QueryBoolean()
  availableNow?: boolean;

  /** Sort: price:asc, price:desc, newest, createdAt:desc */
  @QueryChoice(['price:asc', 'price:desc', 'newest', 'createdAt:desc'])
  sortBy?: string = 'newest';

  /** Page number (1-indexed) */
  @QueryInt(1)
  page?: number = 1;

  /** Results per page (legacy default 20). With view=sections: per-section limit, default 6, capped at 20. */
  @QueryInt(1, 50)
  limit?: number;
}

export class AutocompleteQueryDto {
  /** Search query text */
  @IsString()
  q!: string;

  /** Suggest from one section only (the one the user is inside). */
  @QueryChoice(SEARCHABLE_INDEXES)
  entityType?: SearchableIndex;

  /** Max suggestions to return */
  @QueryInt(1, 20)
  limit?: number = 8;
}
