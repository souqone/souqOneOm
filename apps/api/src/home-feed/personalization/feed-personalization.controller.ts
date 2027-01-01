import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  Put,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { OptionalJwtAuthGuard } from '../../auth/optional-jwt-auth.guard';
import type { JwtPayload } from '../../auth/auth.types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ThrottleGuestsByDevice } from '../../common/decorators/throttle-guests-by-device.decorator';
import { readDeviceIdHeader } from '../../common/utils/device-id';
import { subjectFor } from '../events/feed-events.service';
import { UpdatePersonalizationDto } from './feed-personalization.dto';
import { FeedPersonalizationService, PersonalizationState } from './feed-personalization.service';

/**
 * Works with a token or with X-Device-Id, so a guest
 * can turn personalization off and clear it too. Not behind the home flag,
 * since events are collected from apps that still get the old home too.
 */
@Controller('personalization')
@ThrottleGuestsByDevice()
@UseGuards(OptionalJwtAuthGuard)
export class FeedPersonalizationController {
  constructor(private readonly personalization: FeedPersonalizationService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  get(
    @Headers('x-device-id') deviceHeader: string | undefined,
    @CurrentUser() viewer?: JwtPayload,
  ): Promise<PersonalizationState> {
    return this.personalization.get(
      subjectFor(viewer?.sub ?? null, readDeviceIdHeader(deviceHeader)),
    );
  }

  @Put()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Header('Cache-Control', 'private, no-store')
  set(
    @Body() body: UpdatePersonalizationDto,
    @Headers('x-device-id') deviceHeader: string | undefined,
    @CurrentUser() viewer?: JwtPayload,
  ): Promise<PersonalizationState> {
    return this.personalization.set(
      subjectFor(viewer?.sub ?? null, readDeviceIdHeader(deviceHeader)),
      body.enabled,
    );
  }

  @Delete('data')
  @HttpCode(204)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async clear(
    @Headers('x-device-id') deviceHeader: string | undefined,
    @CurrentUser() viewer?: JwtPayload,
  ): Promise<void> {
    await this.personalization.clear(
      subjectFor(viewer?.sub ?? null, readDeviceIdHeader(deviceHeader)),
    );
  }
}
