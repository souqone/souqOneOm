import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { JwtPayload } from '../auth/auth.types';
import { OptionalJwtAuthGuard } from '../auth/optional-jwt-auth.guard';
import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { SimilarListingsQueryDto } from './dto/similar-listings-query.dto';
import { SimilarService } from './similar.service';

/** GET /{section}/:id/similar. One handler per section, so each path stays a declared route. */
@ApiTags('Similar ads')
@Controller()
@UseGuards(OptionalJwtAuthGuard)
export class SimilarController {
  constructor(private readonly similar: SimilarService) {}

  @Get('listings/:id/similar')
  cars(@Param('id') id: string, @Query() { limit }: SimilarListingsQueryDto, @CurrentUser() viewer?: JwtPayload) {
    return this.similar.find(ENTITY_TYPES.LISTING, id, limit, viewer);
  }

  @Get('buses/:id/similar')
  buses(@Param('id') id: string, @Query() { limit }: SimilarListingsQueryDto, @CurrentUser() viewer?: JwtPayload) {
    return this.similar.find(ENTITY_TYPES.BUS_LISTING, id, limit, viewer);
  }

  @Get('equipment/:id/similar')
  equipment(@Param('id') id: string, @Query() { limit }: SimilarListingsQueryDto, @CurrentUser() viewer?: JwtPayload) {
    return this.similar.find(ENTITY_TYPES.EQUIPMENT_LISTING, id, limit, viewer);
  }

  @Get('parts/:id/similar')
  parts(@Param('id') id: string, @Query() { limit }: SimilarListingsQueryDto, @CurrentUser() viewer?: JwtPayload) {
    return this.similar.find(ENTITY_TYPES.SPARE_PART, id, limit, viewer);
  }

  @Get('services/:id/similar')
  services(@Param('id') id: string, @Query() { limit }: SimilarListingsQueryDto, @CurrentUser() viewer?: JwtPayload) {
    return this.similar.find(ENTITY_TYPES.CAR_SERVICE, id, limit, viewer);
  }

  @Get('operators/:id/similar')
  operators(@Param('id') id: string, @Query() { limit }: SimilarListingsQueryDto, @CurrentUser() viewer?: JwtPayload) {
    return this.similar.find(ENTITY_TYPES.OPERATOR_LISTING, id, limit, viewer);
  }
}
