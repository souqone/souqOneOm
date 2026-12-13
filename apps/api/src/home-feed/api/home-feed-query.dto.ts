import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import {
  FEED_CURSOR_MAX_LENGTH,
  FEED_PAGE_LIMIT_MAX,
  FEED_PAGE_LIMIT_MIN,
  FEED_SECTIONS,
  FeedTab,
} from '../session/feed-session.constants';

/** GET /api/v1/home/feed query (contract section 4). */
export class HomeFeedQueryDto {
  @IsOptional()
  @IsIn(FEED_SECTIONS as unknown as string[])
  section?: FeedTab;

  @IsOptional()
  @IsString()
  @MaxLength(FEED_CURSOR_MAX_LENGTH)
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(FEED_PAGE_LIMIT_MIN)
  @Max(FEED_PAGE_LIMIT_MAX)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  wilayaId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-90)
  @Max(90)
  lat?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-180)
  @Max(180)
  lng?: number;
}
