import { IsIn, IsISO8601, IsOptional } from 'class-validator';
import { FEED_SECTIONS, FeedTab } from '../session/feed-session.constants';

/** GET /api/v1/home/feed/new-count query (contract section 6). */
export class HomeFeedNewCountQueryDto {
  /** generatedAt of the first page. */
  @IsISO8601({ strict: true })
  since!: string;

  @IsOptional()
  @IsIn(FEED_SECTIONS as unknown as string[])
  section?: FeedTab;
}
