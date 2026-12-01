import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ExposePhone } from '../common/decorators/expose-phone.decorator';
import type { JwtPayload } from '../auth/auth.types';
import { AdminModerationService } from './admin-moderation.service';
import { QueryAdminReportsDto } from './dto/query-admin-reports.dto';
import { ResolveReportDto } from './dto/resolve-report.dto';
import { ModerationReasonDto } from './dto/moderation-reason.dto';
import { CreateBannedTermDto } from './dto/create-banned-term.dto';
import { QueryBannedTermsDto } from './dto/query-banned-terms.dto';

@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Throttle({ default: { limit: 20, ttl: 60000 } })
export class AdminModerationController {
  constructor(private readonly adminModerationService: AdminModerationService) {}

  /* ══════════════════════════════════════════════════════════════
     1. REPORTS QUEUE & RESOLUTION
     ══════════════════════════════════════════════════════════════ */

  /**
   * Registered BEFORE 'reports/:id' so NestJS never matches 'open-count' as ':id'.
   */
  @Roles('ADMIN', 'MODERATOR')
  @Get('reports/open-count')
  getOpenCount() {
    return this.adminModerationService.getOpenCount();
  }

  @Roles('ADMIN', 'MODERATOR')
  @ExposePhone()
  @Get('reports')
  listReports(@Query() query: QueryAdminReportsDto) {
    return this.adminModerationService.listReports(query);
  }

  @Roles('ADMIN', 'MODERATOR')
  @ExposePhone()
  @Get('reports/:id')
  getReportDetail(@Param('id') id: string) {
    return this.adminModerationService.getReportDetail(id);
  }

  @Roles('ADMIN', 'MODERATOR')
  @HttpCode(HttpStatus.OK)
  @Post('reports/:id/resolve')
  resolveReport(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ResolveReportDto,
    @Req() req: Request,
  ) {
    return this.adminModerationService.resolveReport(
      admin,
      id,
      dto,
      req.ip,
      req.headers['user-agent'] as string | undefined,
    );
  }

  /* ══════════════════════════════════════════════════════════════
     2. LISTING MODERATION (HIDE / RESTORE)
     ══════════════════════════════════════════════════════════════ */

  @Roles('ADMIN', 'MODERATOR')
  @HttpCode(HttpStatus.OK)
  @Post('listings/:model/:id/hide')
  hideListing(
    @CurrentUser() admin: JwtPayload,
    @Param('model') model: string,
    @Param('id') id: string,
    @Body() dto: ModerationReasonDto,
    @Req() req: Request,
  ) {
    return this.adminModerationService.hideListing(
      admin,
      model,
      id,
      dto,
      req.ip,
      req.headers['user-agent'] as string | undefined,
    );
  }

  @Roles('ADMIN', 'MODERATOR')
  @HttpCode(HttpStatus.OK)
  @Post('listings/:model/:id/restore')
  restoreListing(
    @CurrentUser() admin: JwtPayload,
    @Param('model') model: string,
    @Param('id') id: string,
    @Body() dto: ModerationReasonDto,
    @Req() req: Request,
  ) {
    return this.adminModerationService.restoreListing(
      admin,
      model,
      id,
      dto,
      req.ip,
      req.headers['user-agent'] as string | undefined,
    );
  }

  /* ══════════════════════════════════════════════════════════════
     3. MESSAGE & REVIEW MODERATION
     ══════════════════════════════════════════════════════════════ */

  @Roles('ADMIN', 'MODERATOR')
  @HttpCode(HttpStatus.OK)
  @Post('messages/:id/hide')
  hideMessage(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ModerationReasonDto,
    @Req() req: Request,
  ) {
    return this.adminModerationService.hideMessage(
      admin,
      id,
      dto,
      req.ip,
      req.headers['user-agent'] as string | undefined,
    );
  }

  @Roles('ADMIN', 'MODERATOR')
  @HttpCode(HttpStatus.OK)
  @Post('reviews/:id/hide')
  hideReview(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ModerationReasonDto,
    @Req() req: Request,
  ) {
    return this.adminModerationService.hideReview(
      admin,
      id,
      dto,
      req.ip,
      req.headers['user-agent'] as string | undefined,
    );
  }

  @Roles('ADMIN', 'MODERATOR')
  @HttpCode(HttpStatus.OK)
  @Post('reviews/:id/restore')
  restoreReview(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ModerationReasonDto,
    @Req() req: Request,
  ) {
    return this.adminModerationService.restoreReview(
      admin,
      id,
      dto,
      req.ip,
      req.headers['user-agent'] as string | undefined,
    );
  }

  /* ══════════════════════════════════════════════════════════════
     4. BANNED TERMS (ADMIN ONLY)
     ══════════════════════════════════════════════════════════════ */

  @Roles('ADMIN')
  @Get('banned-terms')
  listBannedTerms(@Query() query: QueryBannedTermsDto) {
    return this.adminModerationService.listBannedTerms(query);
  }

  @Roles('ADMIN')
  @Post('banned-terms')
  addBannedTerm(
    @CurrentUser() admin: JwtPayload,
    @Body() dto: CreateBannedTermDto,
    @Req() req: Request,
  ) {
    return this.adminModerationService.addBannedTerm(
      admin,
      dto,
      req.ip,
      req.headers['user-agent'] as string | undefined,
    );
  }

  @Roles('ADMIN')
  @HttpCode(HttpStatus.OK)
  @Delete('banned-terms/:id')
  deleteBannedTerm(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.adminModerationService.deleteBannedTerm(
      admin,
      id,
      req.ip,
      req.headers['user-agent'] as string | undefined,
    );
  }
}
