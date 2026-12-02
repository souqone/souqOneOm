import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/auth.types';
import { UserBlocksService } from './user-blocks.service';

@Controller('users')
@UseGuards(JwtAuthGuard)
export class UserBlocksController {
  constructor(private readonly userBlocks: UserBlocksService) {}

  @Get('me/blocks')
  async listMyBlocks(
    @CurrentUser() user: JwtPayload,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.userBlocks.listMyBlocks(
      user.sub,
      page ? Number(page) : 1,
      limit ? Number(limit) : 20,
    );
  }

  @Post(':id/block')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async blockUser(
    @CurrentUser() user: JwtPayload,
    @Param('id') targetId: string,
  ) {
    return this.userBlocks.blockUser(user.sub, targetId);
  }

  @Delete(':id/block')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async unblockUser(
    @CurrentUser() user: JwtPayload,
    @Param('id') targetId: string,
  ) {
    return this.userBlocks.unblockUser(user.sub, targetId);
  }
}
