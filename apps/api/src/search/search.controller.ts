import { Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { SearchReindexService } from './search-reindex.service';
import { SearchService } from './search.service';
import { SearchQueryDto, AutocompleteQueryDto } from './dto/search-query.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../auth/optional-jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/auth.types';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { RequireClientContract } from '../common/decorators/require-client-contract.decorator';
import { ThrottleGuestsByDevice } from '../common/decorators/throttle-guests-by-device.decorator';

@Controller('search')
export class SearchController {
  constructor(
    private readonly searchService: SearchService,
    private readonly searchReindex: SearchReindexService,
  ) {}

  /**
   * GET /api/search — Unified search across all entities.
   * Supports full-text, fuzzy, filters, sorting, pagination.
   * Login is optional: a logged-in viewer gets blocked owners filtered out and isOwn on hits.
   */
  @RequireClientContract()
  @ThrottleGuestsByDevice()
  @UseGuards(OptionalJwtAuthGuard)
  @Get()
  search(@Query() dto: SearchQueryDto, @CurrentUser() viewer?: JwtPayload) {
    return this.searchService.search(dto, viewer?.sub);
  }

  /**
   * GET /api/search/autocomplete — Fast autocomplete suggestions.
   */
  @ThrottleGuestsByDevice()
  @UseGuards(OptionalJwtAuthGuard)
  @Get('autocomplete')
  autocomplete(@Query() dto: AutocompleteQueryDto, @CurrentUser() viewer?: JwtPayload) {
    return this.searchService.autocomplete(dto.q, dto.limit, viewer?.sub, dto.entityType);
  }

  /**
   * POST /api/search/reindex — Full re-sync from PostgreSQL, including removal of stale documents.
   * Protected — requires authentication (admin use).
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @Post('reindex')
  reindex() {
    return this.searchReindex.reindex();
  }
}
