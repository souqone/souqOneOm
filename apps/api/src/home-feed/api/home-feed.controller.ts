import { BadRequestException, Controller, Get, Headers, Header, Query, UseGuards } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { OptionalJwtAuthGuard } from '../../auth/optional-jwt-auth.guard';
import type { JwtPayload } from '../../auth/auth.types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { HomeFeedQueryDto } from './home-feed-query.dto';
import { HomeFeedResponse } from './home-feed.contract';
import { HomeFeedService } from './home-feed.service';

/**
 * Reads X-Device-Id for a guest (G9). Missing is fine; present but not a
 * UUID v4 is a 400, so a bad header never becomes a shared interest key.
 */
export function readDeviceId(raw: string | string[] | undefined): string | null {
  if (raw === undefined) return null;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value === '') return null;
  if (!isUUID(value, 4)) {
    throw new BadRequestException({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      message: 'X-Device-Id غير صالح',
    });
  }
  return value.toLowerCase();
}

/** Smart home feed (contract section 4). Off unless HOME_FEED_V2_ENABLED or the allowlist says so. */
@Controller('home/feed')
export class HomeFeedController {
  constructor(private readonly feed: HomeFeedService) {}

  /** The app asks this before it shows the new home (G15). */
  @Get('config')
  @UseGuards(OptionalJwtAuthGuard)
  @Header('Cache-Control', 'private, no-store')
  config(@CurrentUser() viewer?: JwtPayload): { enabled: boolean } {
    return { enabled: this.feed.isEnabledFor(viewer?.sub ?? null) };
  }

  @Get()
  @UseGuards(OptionalJwtAuthGuard)
  @Header('Cache-Control', 'private, no-store')
  getFeed(
    @Query() query: HomeFeedQueryDto,
    @Headers('x-device-id') deviceHeader: string | undefined,
    @CurrentUser() viewer?: JwtPayload,
  ): Promise<HomeFeedResponse> {
    const userId = viewer?.sub ?? null;
    const deviceId = readDeviceId(deviceHeader);
    return this.feed.getFeed({ userId, deviceId: userId ? null : deviceId, query });
  }
}
