import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  CONTRACT_ENTITY_TYPES,
  FEED_EVENT_SECTIONS,
  FEED_EVENT_SOURCES,
  FEED_EVENT_TYPES,
  FeedEventType,
  MAX_EVENTS_PER_BATCH,
  SIMILAR_SOURCE,
} from './feed-events.constants';

const ON_LISTING: readonly FeedEventType[] = ['impression', 'open_detail', 'dwell'];
const WITH_SOURCE: readonly FeedEventType[] = ['impression', 'open_detail'];
const WITH_SECTION: readonly FeedEventType[] = ['search', 'filter_apply'];
const SAFE_ID = /^[A-Za-z0-9_-]{8,64}$/;

const isFromSimilarRow = (o: FeedEventDto) => WITH_SOURCE.includes(o.type) && o.source === SIMILAR_SOURCE;

/** One event of POST /api/v1/events. */
export class FeedEventDto {
  /**
   * A unique id the app gives each event, so a batch sent twice counts
   * once. Optional, because the first contract had no id.
   */
  @IsOptional()
  @IsString()
  @Matches(SAFE_ID)
  id?: string;

  @IsIn(FEED_EVENT_TYPES as unknown as string[])
  type!: FeedEventType;

  @IsISO8601({ strict: true })
  at!: string;

  @ValidateIf((o: FeedEventDto) => ON_LISTING.includes(o.type))
  @IsIn(CONTRACT_ENTITY_TYPES)
  entityType?: string;

  @ValidateIf((o: FeedEventDto) => ON_LISTING.includes(o.type))
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/)
  entityId?: string;

  @ValidateIf((o: FeedEventDto) => WITH_SOURCE.includes(o.type))
  @IsIn(FEED_EVENT_SOURCES as unknown as string[])
  source?: string;

  /** The home's page session. A card in a similar row has a serving instead. */
  @ValidateIf((o: FeedEventDto) => o.type === 'impression' && !isFromSimilarRow(o))
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/)
  sessionId?: string;

  /** The serving a similar row's card came with. */
  @ValidateIf(isFromSimilarRow)
  @IsString()
  @Matches(SAFE_ID)
  servingId?: string;

  /** The card's place in the home feed or in the similar row. */
  @ValidateIf((o: FeedEventDto) => o.type === 'impression' || isFromSimilarRow(o))
  @IsInt()
  @Min(0)
  @Max(10_000)
  position?: number;

  @ValidateIf((o: FeedEventDto) => o.type === 'dwell')
  @IsInt()
  @Min(0)
  @Max(24 * 60 * 60 * 1000)
  dwellMs?: number;

  @ValidateIf((o: FeedEventDto) => WITH_SECTION.includes(o.type))
  @IsIn(FEED_EVENT_SECTIONS as unknown as string[])
  section?: string;

  @ValidateIf((o: FeedEventDto) => o.type === 'search')
  @IsString()
  @MaxLength(100)
  query?: string;

  @ValidateIf((o: FeedEventDto) => o.type === 'filter_apply')
  @IsObject()
  filters?: Record<string, unknown>;
}

/** POST /api/v1/events body. */
export class FeedEventsBatchDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_EVENTS_PER_BATCH)
  @ValidateNested({ each: true })
  @Type(() => FeedEventDto)
  events!: FeedEventDto[];
}

export interface FeedEventsResponse {
  accepted: number;
  dropped: number;
}
