import {
  Controller, Get, Post, Patch, Delete, Body, Param, Query,
  UseGuards, Req,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TermsAcceptedGuard } from '../moderation/terms-accepted.guard';
import { OptionalJwtAuthGuard } from '../auth/optional-jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/auth.types';
import { OperatorsService } from './operators.service';
import { CreateOperatorListingDto } from './dto/create-operator-listing.dto';
import { UpdateOperatorListingDto } from './dto/update-operator-listing.dto';
import { QueryOperatorListingsDto } from './dto/query-operator-listings.dto';
import { RequestDeletionDto } from './dto/request-deletion.dto';
import { UpdateOperatorAvailabilityDto } from './dto/update-operator-availability.dto';
import { RequireClientContract } from '../common/decorators/require-client-contract.decorator';
import { ThrottleGuestsByDevice } from '../common/decorators/throttle-guests-by-device.decorator';

@Controller('operators')
export class OperatorsController {
  constructor(private readonly svc: OperatorsService) {}

  @RequireClientContract()
  @UseGuards(JwtAuthGuard, TermsAcceptedGuard)
  @Post()
  create(@Body() dto: CreateOperatorListingDto, @CurrentUser() user: JwtPayload) {
    return this.svc.create(dto, user.sub);
  }

  @RequireClientContract()
  @ThrottleGuestsByDevice()
  @UseGuards(OptionalJwtAuthGuard)
  @Get()
  findAll(@Query() query: QueryOperatorListingsDto, @CurrentUser() viewer?: JwtPayload) {
    return this.svc.findAll(query, viewer?.sub);
  }

  @UseGuards(JwtAuthGuard)
  @Get('my')
  my(@CurrentUser() user: JwtPayload) {
    return this.svc.my(user.sub);
  }

  @UseGuards(OptionalJwtAuthGuard)
  @Get(':id/similar')
  findSimilar(
    @Param('id') id: string,
    @Query('limit') limit?: string,
    @CurrentUser() user?: JwtPayload,
  ) {
    return this.svc.findSimilar(id, limit ? parseInt(limit, 10) : undefined, user);
  }

  @UseGuards(OptionalJwtAuthGuard)
  @Get(':id')
  findOne(
    @Param('id') id: string,
    @Req() req: Request,
    @CurrentUser() user?: JwtPayload,
  ) {
    return this.svc.findOne(id, user, req.ip);
  }

  @RequireClientContract()
  @UseGuards(JwtAuthGuard)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateOperatorListingDto, @CurrentUser() user: JwtPayload) {
    return this.svc.update(id, user.sub, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Patch(':id/availability')
  setAvailability(
    @Param('id') id: string,
    @Body() dto: UpdateOperatorAvailabilityDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.svc.setAvailability(id, user.sub, dto.isAvailableForWork);
  }

  @UseGuards(JwtAuthGuard)
  @Delete('deletion-requests/:id')
  cancelDeletionRequest(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.svc.cancelDeletionRequest(id, user.sub);
  }

  @UseGuards(JwtAuthGuard)
  @Delete(':id')
  requestDeletion(
    @Param('id') id: string,
    @Body() body: RequestDeletionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.svc.requestDeletion(id, user.sub, body?.reason);
  }
}
