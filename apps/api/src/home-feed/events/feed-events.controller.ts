import { Body, Controller, Header, Headers, HttpCode, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { OptionalJwtAuthGuard } from '../../auth/optional-jwt-auth.guard';
import type { JwtPayload } from '../../auth/auth.types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ThrottleGuestsByDevice } from '../../common/decorators/throttle-guests-by-device.decorator';
import { readDeviceIdHeader } from '../../common/utils/device-id';
import { EVENT_BATCHES_PER_MINUTE } from './feed-events.constants';
import { FeedEventsBatchDto, FeedEventsResponse } from './feed-events.dto';
import { FeedDeviceMergeService } from '../personalization/feed-device-merge.service';
import { FeedEventsService } from './feed-events.service';

/**
 * POST /api/v1/events (contract section 7). Not behind the home flag: plan
 * G26 has the app send events from the current home for a week before the
 * new home opens, so there are numbers to compare.
 */
@Controller('events')
@ThrottleGuestsByDevice()
export class FeedEventsController {
  constructor(
    private readonly events: FeedEventsService,
    private readonly merge: FeedDeviceMergeService,
  ) {}

  @Post()
  @HttpCode(202)
  @UseGuards(OptionalJwtAuthGuard)
  @Throttle({ default: { limit: EVENT_BATCHES_PER_MINUTE, ttl: 60_000 } })
  @Header('Cache-Control', 'private, no-store')
  ingest(
    @Body() body: FeedEventsBatchDto,
    @Headers('x-device-id') deviceHeader: string | undefined,
    @CurrentUser() viewer?: JwtPayload,
  ): Promise<FeedEventsResponse> {
    const userId = viewer?.sub ?? null;
    const deviceId = readDeviceIdHeader(deviceHeader);
    // Contract section 3: a token and a device id together merge the device once.
    void this.merge.mergeIfNeeded(userId, deviceId);
    return this.events.ingest({ userId, deviceId, events: body.events, now: new Date() });
  }
}
