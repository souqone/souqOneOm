import { Controller, Get, Headers, Header, NotFoundException, Query, UseGuards } from '@nestjs/common';
import { OptionalJwtAuthGuard } from '../../auth/optional-jwt-auth.guard';
import type { JwtPayload } from '../../auth/auth.types';
import { CLIENT_CONTRACT_HEADER } from '../../common/config/client-contract.config';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ThrottleGuestsByDevice } from '../../common/decorators/throttle-guests-by-device.decorator';
import { readDeviceIdHeader } from '../../common/utils/device-id';
import { FeedDeviceMergeService } from '../personalization/feed-device-merge.service';
import { FeedNewCountService, NewCountResponse } from './feed-new-count.service';
import { HomeFeedNewCountQueryDto } from './home-feed-new-count.dto';
import { feedScopeOf } from './feed-scope';
import { HomeFeedQueryDto } from './home-feed-query.dto';
import { HomeFeedResponse } from './home-feed.contract';
import { HomeFeedService } from './home-feed.service';
import { isLegacyHomeClient, LegacyHomeFeedResponse } from './legacy-home-feed';

/** Smart home feed (contract section 4). Off unless HOME_FEED_V2_ENABLED or the allowlist says so. */
@Controller('home/feed')
@ThrottleGuestsByDevice()
export class HomeFeedController {
  constructor(
    private readonly feed: HomeFeedService,
    private readonly newCount: FeedNewCountService,
    private readonly merge: FeedDeviceMergeService,
  ) {}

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
    @Headers(CLIENT_CONTRACT_HEADER) contractHeader: string | undefined,
    @CurrentUser() viewer?: JwtPayload,
  ): Promise<HomeFeedResponse | LegacyHomeFeedResponse> {
    const userId = viewer?.sub ?? null;
    const deviceId = readDeviceIdHeader(deviceHeader);
    // Contract section 3: a token and a device id together merge the device once.
    void this.merge.mergeIfNeeded(userId, deviceId);
    return this.feed.getFeed({
      userId,
      deviceId: userId ? null : deviceId,
      query,
      legacy: isLegacyHomeClient(contractHeader),
    });
  }

  /** New listings since the first page (contract section 6). The app asks every minute while the home is open. */
  @Get('new-count')
  @UseGuards(OptionalJwtAuthGuard)
  @Header('Cache-Control', 'private, no-store')
  getNewCount(
    @Query() query: HomeFeedNewCountQueryDto,
    @Headers('x-device-id') deviceHeader: string | undefined,
    @Headers(CLIENT_CONTRACT_HEADER) contractHeader: string | undefined,
    @CurrentUser() viewer?: JwtPayload,
  ): Promise<NewCountResponse> {
    const userId = viewer?.sub ?? null;
    readDeviceIdHeader(deviceHeader);
    if (!this.feed.isEnabledFor(userId)) {
      throw new NotFoundException({ statusCode: 404, code: 'HOME_FEED_DISABLED', message: 'الصفحة غير متاحة' });
    }
    const scope = feedScopeOf(query.section ?? 'all', isLegacyHomeClient(contractHeader));
    return this.newCount.count({ scope, since: query.since, userId });
  }
}
