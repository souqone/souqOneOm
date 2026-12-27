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
import { ServicesService } from './services.service';
import { CreateServiceDto } from './dto/create-service.dto';
import { UpdateServiceDto } from './dto/update-service.dto';
import { QueryServicesDto } from './dto/query-services.dto';
import { RequireClientContract } from '../common/decorators/require-client-contract.decorator';
import { ThrottleGuestsByDevice } from '../common/decorators/throttle-guests-by-device.decorator';
import { OwnerStatusCommandDto } from '../common/listing-status/owner-status-command.dto';

@Controller('services')
export class ServicesController {
  constructor(private readonly servicesService: ServicesService) {}

  @RequireClientContract()
  @UseGuards(JwtAuthGuard, TermsAcceptedGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post()
  create(@Body() dto: CreateServiceDto, @CurrentUser() user: JwtPayload) {
    return this.servicesService.create(dto, user.sub);
  }

  @RequireClientContract()
  @ThrottleGuestsByDevice()
  @UseGuards(OptionalJwtAuthGuard)
  @Get()
  findAll(@Query() query: QueryServicesDto, @CurrentUser() viewer?: JwtPayload) {
    return this.servicesService.findAll(query, viewer?.sub);
  }

  @UseGuards(JwtAuthGuard)
  @Get('my')
  myServices(@CurrentUser() user: JwtPayload, @Query() query: PaginationQueryDto) {
    return this.servicesService.myListings(user.sub, query.page ?? 1, query.limit ?? 20);
  }

  @UseGuards(OptionalJwtAuthGuard)
  @Get('slug/:slug')
  findBySlug(@Param('slug') slug: string, @Req() req: Request, @CurrentUser() user?: JwtPayload) {
    return this.servicesService.findBySlug(slug, req.ip, user);
  }

  @UseGuards(OptionalJwtAuthGuard)
  @Get(':id/similar')
  findSimilar(
    @Param('id') id: string,
    @Query('limit') limit?: string,
    @CurrentUser() user?: JwtPayload,
  ) {
    return this.servicesService.findSimilar(id, limit ? parseInt(limit, 10) : 8, user);
  }

  @UseGuards(OptionalJwtAuthGuard)
  @Get(':id')
  findOne(@Param('id') id: string, @Req() req: Request, @CurrentUser() user?: JwtPayload) {
    return this.servicesService.findOne(id, req.ip, user);
  }

  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post(':id/archive')
  archive(@Param('id') id: string, @Body() dto: OwnerStatusCommandDto, @CurrentUser() user: JwtPayload) {
    return this.servicesService.archive(id, user.sub, dto.version);
  }

  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post(':id/restore')
  restore(@Param('id') id: string, @Body() dto: OwnerStatusCommandDto, @CurrentUser() user: JwtPayload) {
    return this.servicesService.restore(id, user.sub, dto.version);
  }

  @RequireClientContract()
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateServiceDto, @CurrentUser() user: JwtPayload) {
    return this.servicesService.update(id, user.sub, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.servicesService.remove(id, user.sub);
  }
}
