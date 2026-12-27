import {
  Controller, Get, Post, Patch, Delete, Body, Param, Query,
  UseGuards, Req,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TermsAcceptedGuard } from '../moderation/terms-accepted.guard';
import { OptionalJwtAuthGuard } from '../auth/optional-jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import type { JwtPayload } from '../auth/auth.types';
import { EquipmentListingsService } from './equipment-listings.service';
import { CreateEquipmentListingDto } from './dto/create-equipment-listing.dto';
import { UpdateEquipmentListingDto } from './dto/update-equipment-listing.dto';
import { QueryEquipmentListingsDto } from './dto/query-equipment-listings.dto';
import { RequireClientContract } from '../common/decorators/require-client-contract.decorator';
import { ThrottleGuestsByDevice } from '../common/decorators/throttle-guests-by-device.decorator';

@Controller('equipment')
export class EquipmentController {
  constructor(private readonly svc: EquipmentListingsService) {}

  @RequireClientContract()
  @UseGuards(JwtAuthGuard, TermsAcceptedGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post()
  create(@Body() dto: CreateEquipmentListingDto, @CurrentUser() user: JwtPayload) {
    return this.svc.create(dto, user.sub);
  }

  @RequireClientContract()
  @ThrottleGuestsByDevice()
  @UseGuards(OptionalJwtAuthGuard)
  @Get()
  findAll(@Query() query: QueryEquipmentListingsDto, @CurrentUser() viewer?: JwtPayload) {
    return this.svc.findAll(query, viewer?.sub);
  }

  @UseGuards(JwtAuthGuard)
  @Get('my')
  my(@CurrentUser() user: JwtPayload, @Query() query: PaginationQueryDto) {
    return this.svc.my(user.sub, query.page ?? 1, query.limit ?? 20);
  }

  @UseGuards(OptionalJwtAuthGuard)
  @Get('slug/:slug')
  findBySlug(@Param('slug') slug: string, @Req() req: Request, @CurrentUser() user?: JwtPayload) {
    return this.svc.findBySlug(slug, user, req.ip);
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id/status-history')
  getStatusHistory(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.svc.getStatusHistory(id, user.sub);
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id/stats')
  getStats(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.svc.getStats(id, user.sub);
  }

  @UseGuards(OptionalJwtAuthGuard)
  @Get(':id/similar')
  findSimilar(
    @Param('id') id: string,
    @Query('limit') limit?: string,
    @CurrentUser() user?: JwtPayload,
  ) {
    return this.svc.findSimilar(id, limit ? parseInt(limit, 10) : 8, user);
  }

  @UseGuards(OptionalJwtAuthGuard)
  @Get(':id')
  findOne(@Param('id') id: string, @Req() req: Request, @CurrentUser() user?: JwtPayload) {
    return this.svc.findOne(id, user, req.ip);
  }

  @RequireClientContract()
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateEquipmentListingDto, @CurrentUser() user: JwtPayload) {
    return this.svc.update(id, user.sub, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.svc.remove(id, user.sub);
  }

  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post(':id/images')
  addImages(@Param('id') id: string, @Body() body: { urls: string[] }, @CurrentUser() user: JwtPayload) {
    return this.svc.addImages(id, user.sub, body.urls);
  }

  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Delete('images/:imageId')
  removeImage(@Param('imageId') imageId: string, @CurrentUser() user: JwtPayload) {
    return this.svc.removeImage(imageId, user.sub);
  }
}
