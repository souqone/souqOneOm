import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import type { Request } from 'express';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TermsAcceptedGuard } from '../moderation/terms-accepted.guard';
import { OptionalJwtAuthGuard } from '../auth/optional-jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/auth.types';
import { ListingsService } from './listings.service';
import { CreateListingDto } from './dto/create-listing.dto';
import { UpdateListingDto } from './dto/update-listing.dto';
import { QueryListingsDto } from './dto/query-listings.dto';
import { SimilarListingsQueryDto } from './dto/similar-listings-query.dto';
import { RequireClientContract } from '../common/decorators/require-client-contract.decorator';
import { ThrottleGuestsByDevice } from '../common/decorators/throttle-guests-by-device.decorator';
import { OwnerStatusCommandDto } from '../common/listing-status/owner-status-command.dto';

@ApiTags('Listings')
@ApiBearerAuth()
@Controller('listings')
export class ListingsController {
  constructor(private readonly listingsService: ListingsService) {}

  @RequireClientContract()
  @UseGuards(JwtAuthGuard, TermsAcceptedGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({ summary: 'Create a new car listing' })
  @Post()
  create(@Body() dto: CreateListingDto, @CurrentUser() user: JwtPayload) {
    return this.listingsService.create(dto, user.sub);
  }

  @RequireClientContract()
  @ThrottleGuestsByDevice()
  @UseGuards(OptionalJwtAuthGuard)
  @Get()
  findAll(@Query() query: QueryListingsDto, @CurrentUser() viewer?: JwtPayload) {
    return this.listingsService.findAll(query, viewer?.sub);
  }

  @UseGuards(OptionalJwtAuthGuard)
  @ApiOperation({ summary: 'Active car listings per maker' })
  @Get('brand-counts')
  countByMake(@CurrentUser() viewer?: JwtPayload) {
    return this.listingsService.countByMake(viewer?.sub);
  }

  @UseGuards(JwtAuthGuard)
  @Get('my')
  findMy(@Query() query: QueryListingsDto, @CurrentUser() user: JwtPayload) {
    return this.listingsService.findMyListings({ ...query, sellerId: user.sub });
  }

  @UseGuards(OptionalJwtAuthGuard)
  @Get(':id')
  findOne(
    @Param('id') id: string,
    @Req() req: Request,
    @CurrentUser() user?: JwtPayload,
  ) {
    return this.listingsService.findOne(id, user, req.ip);
  }

  @UseGuards(OptionalJwtAuthGuard)
  @Get(':id/similar')
  findSimilar(
    @Param('id') id: string,
    @Query() query: SimilarListingsQueryDto,
    @CurrentUser() user?: JwtPayload,
  ) {
    return this.listingsService.findSimilar(id, query.limit, user);
  }

  @UseGuards(OptionalJwtAuthGuard)
  @Get('slug/:slug')
  findBySlug(
    @Param('slug') slug: string,
    @Req() req: Request,
    @CurrentUser() user?: JwtPayload,
  ) {
    return this.listingsService.findBySlug(slug, user, req.ip);
  }

  @RequireClientContract()
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({ summary: 'Update a car listing (Requires version field for OCC)' })
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateListingDto, @CurrentUser() user: JwtPayload) {
    if (dto.version === undefined) {
      throw new BadRequestException('version is required');
    }
    return this.listingsService.update(id, dto, user.sub);
  }

  @UseGuards(JwtAuthGuard)
  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.listingsService.remove(id, user.sub);
  }

  // ─── Status Commands ───

  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post(':id/submit')
  submit(@Param('id') id: string, @Body() dto: OwnerStatusCommandDto, @CurrentUser() user: JwtPayload) {
    return this.listingsService.submitListing(id, user.sub, dto.version);
  }

  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post(':id/mark-sold')
  markSold(@Param('id') id: string, @Body() dto: OwnerStatusCommandDto, @CurrentUser() user: JwtPayload) {
    return this.listingsService.markListingSold(id, user.sub, dto.version);
  }

  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post(':id/archive')
  archive(@Param('id') id: string, @Body() dto: OwnerStatusCommandDto, @CurrentUser() user: JwtPayload) {
    return this.listingsService.archiveListing(id, user.sub, dto.version);
  }

  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post(':id/restore')
  restore(@Param('id') id: string, @Body() dto: OwnerStatusCommandDto, @CurrentUser() user: JwtPayload) {
    return this.listingsService.restoreListing(id, user.sub, dto.version);
  }

  @Get('search/suggestions')
  async getSuggestions(@Query('q') q?: string) {
    if (!q || q.length < 2) return [];
    return this.listingsService.getSuggestions(q);
  }
}
