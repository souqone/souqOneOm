import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  NotificationType,
  Prisma,
  ReportReason,
  ReportSource,
  ReportStatus,
  ReportTargetType,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { AdminAuditService } from '../admin-audit/admin-audit.service';
import {
  BANNED_TERM_ADD,
  BANNED_TERM_DELETE,
  LISTING_MODERATION_HIDE,
  LISTING_MODERATION_RESTORE,
  MESSAGE_MODERATION_HIDE,
  REPORT_RESOLVE,
  REVIEW_MODERATION_HIDE,
  REVIEW_MODERATION_RESTORE,
} from '../admin-audit/admin-audit-actions.constant';
import { AdminUsersService } from '../admin-users/admin-users.service';
import { maskEmail, maskPhone } from '../admin-users/utils/pii-masker.util';
import { NotificationsService } from '../notifications/notifications.service';
import { ENTITY_TYPES, EntityType } from '../common/constants/entity-types.constants';
import { CHAT_EVENTS } from '../chat/chat.events';
import { normalizeArabicText } from '../common/utils/normalize-arabic-text.util';
import { isPrismaUniqueError } from '../common/utils/prisma-error.util';
import type { JwtPayload } from '../auth/auth.types';
import { QueryAdminReportsDto } from './dto/query-admin-reports.dto';
import { ResolveReportDto } from './dto/resolve-report.dto';
import { ModerationReasonDto } from './dto/moderation-reason.dto';
import { CreateBannedTermDto } from './dto/create-banned-term.dto';
import { QueryBannedTermsDto } from './dto/query-banned-terms.dto';
import {
  AdminBannedTermItem,
  AdminGroupedReportItem,
  AdminListingModerationResponse,
  AdminMessageHideResponse,
  AdminReportDetailResponse,
  AdminReportsListResponse,
  AdminResolveReportResponse,
  AdminReviewModerationResponse,
  AdminTargetOwnerSummary,
  AdminTargetPreview,
  MODERATABLE_LISTING_MODELS,
  ModeratableListingModel,
  ReportResolutionAction,
} from './admin-moderation.types';

import { BANNED_TERMS_CHANGED_EVENT } from '../moderation/moderation.events';
export { BANNED_TERMS_CHANGED_EVENT };

interface ListingModerationRecord {
  id: string;
  ownerId: string;
  title: string;
  hiddenByModeration: boolean;
  moderationReason: string | null;
  moderatedAt: Date | null;
  moderatedById: string | null;
}

const MODEL_TO_ENTITY_TYPE: Readonly<Record<ModeratableListingModel, EntityType>> = {
  listing: ENTITY_TYPES.LISTING,
  busListing: ENTITY_TYPES.BUS_LISTING,
  equipmentListing: ENTITY_TYPES.EQUIPMENT_LISTING,
  operatorListing: ENTITY_TYPES.OPERATOR_LISTING,
  sparePart: ENTITY_TYPES.SPARE_PART,
  carService: ENTITY_TYPES.CAR_SERVICE,
};

function formatAuditReason(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 10) {
    return trimmed;
  }
  return `Moderation: ${trimmed}`;
}

function isModeratableListingModel(value: string): value is ModeratableListingModel {
  return (MODERATABLE_LISTING_MODELS as readonly string[]).includes(value);
}

@Injectable()
export class AdminModerationService {
  private readonly logger = new Logger(AdminModerationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly adminAuditService: AdminAuditService,
    private readonly adminUsersService: AdminUsersService,
    private readonly notificationsService: NotificationsService,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  /* ══════════════════════════════════════════════════════════════
     1. REPORTS QUEUE & DETAIL
     ══════════════════════════════════════════════════════════════ */

  async getOpenCount(): Promise<{ openCount: number }> {
    const openCount = await this.prisma.report.count({
      where: { status: ReportStatus.OPEN },
    });
    return { openCount };
  }

  async listReports(query: QueryAdminReportsDto): Promise<AdminReportsListResponse> {
    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 20, 50);

    const where: Prisma.ReportWhereInput = {};
    if (query.status) {
      where.status = query.status;
    }
    if (query.targetType) {
      where.targetType = query.targetType;
    }

    // Never select reporterId in admin read queries
    const rows = await this.prisma.report.findMany({
      where,
      select: {
        id: true,
        source: true,
        targetType: true,
        targetId: true,
        targetModel: true,
        targetOwnerId: true,
        reason: true,
        status: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    interface GroupAccumulator {
      representativeReportId: string;
      targetType: ReportTargetType;
      targetId: string;
      targetModel: string | null;
      targetOwnerId: string | null;
      status: ReportStatus;
      source: ReportSource;
      reporterCount: number;
      reasonCounts: Map<ReportReason, number>;
      topReason: ReportReason;
      firstReportedAt: Date;
      lastReportedAt: Date;
    }

    const groups = new Map<string, GroupAccumulator>();
    for (const row of rows) {
      const key = `${row.targetType}:${row.targetId}`;
      const existing = groups.get(key);
      if (!existing) {
        const reasonCounts = new Map<ReportReason, number>([[row.reason, 1]]);
        groups.set(key, {
          representativeReportId: row.id,
          targetType: row.targetType,
          targetId: row.targetId,
          targetModel: row.targetModel,
          targetOwnerId: row.targetOwnerId,
          status: row.status,
          source: row.source,
          reporterCount: 1,
          reasonCounts,
          topReason: row.reason,
          firstReportedAt: row.createdAt,
          lastReportedAt: row.createdAt,
        });
      } else {
        existing.reporterCount += 1;
        if (row.status === ReportStatus.OPEN) {
          existing.status = ReportStatus.OPEN;
        }
        if (row.source === ReportSource.USER) {
          existing.source = ReportSource.USER;
        }
        if (row.createdAt < existing.firstReportedAt) {
          existing.firstReportedAt = row.createdAt;
        }
        if (row.createdAt > existing.lastReportedAt) {
          existing.lastReportedAt = row.createdAt;
          existing.representativeReportId = row.id;
        }
        const nextCount = (existing.reasonCounts.get(row.reason) ?? 0) + 1;
        existing.reasonCounts.set(row.reason, nextCount);
        const topCount = existing.reasonCounts.get(existing.topReason) ?? 0;
        if (nextCount > topCount) {
          existing.topReason = row.reason;
        }
      }
    }

    const sortedGroups = Array.from(groups.values()).sort(
      (a, b) => b.lastReportedAt.getTime() - a.lastReportedAt.getTime(),
    );

    const total = sortedGroups.length;
    const start = (page - 1) * limit;
    const paged = sortedGroups.slice(start, start + limit);

    const items: AdminGroupedReportItem[] = await Promise.all(
      paged.map(async (g) => {
        const targetPreview = await this.buildTargetPreview(
          g.targetType,
          g.targetId,
          g.targetModel,
          g.targetOwnerId,
        );
        return {
          representativeReportId: g.representativeReportId,
          targetType: g.targetType,
          targetId: g.targetId,
          targetModel: g.targetModel,
          status: g.status,
          source: g.source,
          reporterCount: g.reporterCount,
          topReason: g.topReason,
          firstReportedAt: g.firstReportedAt,
          lastReportedAt: g.lastReportedAt,
          targetPreview,
        };
      }),
    );

    return {
      items,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getReportDetail(id: string): Promise<AdminReportDetailResponse> {
    // Never select reporterId
    const report = await this.prisma.report.findUnique({
      where: { id },
      select: {
        id: true,
        source: true,
        targetType: true,
        targetId: true,
        targetModel: true,
        targetOwnerId: true,
        reason: true,
        details: true,
        status: true,
        resolvedById: true,
        resolvedAt: true,
        action: true,
        resolutionNote: true,
        createdAt: true,
      },
    });

    if (!report) {
      throw new NotFoundException('البلاغ غير موجود');
    }

    // All reports on the same target: ONLY reason + details + createdAt (never reporterId)
    const [targetReports, targetPreview] = await Promise.all([
      this.prisma.report.findMany({
        where: {
          targetType: report.targetType,
          targetId: report.targetId,
        },
        select: {
          reason: true,
          details: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.buildTargetPreview(
        report.targetType,
        report.targetId,
        report.targetModel,
        report.targetOwnerId,
      ),
    ]);

    const ownerId = report.targetOwnerId ?? targetPreview.owner?.id ?? null;
    let previousReportCount = 0;
    let previousAuditActions: AdminReportDetailResponse['ownerHistory']['previousAuditActions'] = [];

    if (ownerId) {
      const [count, logs] = await Promise.all([
        this.prisma.report.count({
          where: { targetOwnerId: ownerId },
        }),
        this.prisma.adminAuditLog.findMany({
          where: {
            targetType: 'User',
            targetId: ownerId,
          },
          select: {
            id: true,
            action: true,
            targetType: true,
            targetId: true,
            reason: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 20,
        }),
      ]);
      previousReportCount = count;
      previousAuditActions = logs;
    }

    return {
      report,
      targetPreview,
      targetReports,
      ownerHistory: {
        ownerId,
        previousReportCount,
        previousAuditActions,
      },
    };
  }

  /* ══════════════════════════════════════════════════════════════
     2. RESOLVE REPORT (ATOMIC TRANSACTION)
     ══════════════════════════════════════════════════════════════ */

  async resolveReport(
    admin: JwtPayload,
    id: string,
    dto: ResolveReportDto,
    ip?: string,
    userAgent?: string,
  ): Promise<AdminResolveReportResponse> {
    if (dto.action === ReportResolutionAction.BAN_OWNER && admin.role !== UserRole.ADMIN) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'ADMIN_ONLY_ACTION',
        message: 'حظر الحساب مسموح للمدير العام فقط',
      });
    }

    if (dto.action === ReportResolutionAction.SUSPEND_OWNER) {
      if (dto.suspendDays === undefined || dto.suspendDays === null) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'SUSPEND_DAYS_REQUIRED',
          message: 'مدة الإيقاف بالأيام مطلوبة عند اختيار إيقاف صاحب المحتوى',
        });
      }
    } else if (dto.suspendDays !== undefined && dto.suspendDays !== null) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'SUSPEND_DAYS_NOT_ALLOWED',
        message: 'مدة الإيقاف مسموحة فقط عند اختيار إيقاف صاحب المحتوى',
      });
    }

    const trimmedNote = dto.note.trim();
    if (!trimmedNote) {
      throw new BadRequestException('ملاحظة المعالجة مطلوبة');
    }

    const postCommitTasks: Array<() => Promise<void>> = [];
    const now = new Date();

    const response = await this.prisma.$transaction(async (tx) => {
      const report = await tx.report.findUnique({
        where: { id },
        select: {
          id: true,
          targetType: true,
          targetId: true,
          targetModel: true,
          targetOwnerId: true,
          status: true,
        },
      });

      if (!report) {
        throw new NotFoundException('البلاغ غير موجود');
      }

      if (report.status !== ReportStatus.OPEN) {
        throw new ConflictException({
          statusCode: 409,
          code: 'REPORT_ALREADY_RESOLVED',
          message: 'تم التعامل مع هذا البلاغ مسبقاً',
        });
      }

      const nextStatus =
        dto.action === ReportResolutionAction.DISMISS
          ? ReportStatus.DISMISSED
          : ReportStatus.ACTIONED;

      const updatedBatch = await tx.report.updateMany({
        where: {
          targetType: report.targetType,
          targetId: report.targetId,
          status: ReportStatus.OPEN,
        },
        data: {
          status: nextStatus,
          resolvedById: admin.sub,
          resolvedAt: now,
          action: dto.action,
          resolutionNote: trimmedNote,
        },
      });

      if (dto.action === ReportResolutionAction.HIDE_TARGET) {
        if (report.targetType === ReportTargetType.LISTING) {
          if (!report.targetModel || !isModeratableListingModel(report.targetModel)) {
            throw new BadRequestException({
              statusCode: 400,
              code: 'INVALID_LISTING_MODEL',
              message: 'نوع الإعلان في البلاغ غير صالح',
            });
          }
          const outcome = await this.hideListingInTransaction(
            tx,
            report.targetModel,
            report.targetId,
            admin,
            trimmedNote,
            ip,
            userAgent,
          );
          if (outcome.postCommit) {
            postCommitTasks.push(outcome.postCommit);
          }
        } else if (report.targetType === ReportTargetType.MESSAGE) {
          const outcome = await this.hideMessageInTransaction(
            tx,
            report.targetId,
            admin,
            trimmedNote,
            ip,
            userAgent,
          );
          if (outcome.postCommit) {
            postCommitTasks.push(outcome.postCommit);
          }
        } else if (report.targetType === ReportTargetType.REVIEW) {
          await this.setReviewModerationInTransaction(
            tx,
            report.targetId,
            true,
            admin,
            trimmedNote,
            ip,
            userAgent,
          );
        } else {
          throw new BadRequestException({
            statusCode: 400,
            code: 'INVALID_ACTION_FOR_TARGET',
            message: 'لا يمكن إخفاء حساب مستخدم بهذا الإجراء؛ استخدم الإيقاف أو الحظر',
          });
        }
      } else if (dto.action === ReportResolutionAction.SUSPEND_OWNER) {
        if (!report.targetOwnerId) {
          throw new BadRequestException({
            statusCode: 400,
            code: 'TARGET_OWNER_MISSING',
            message: 'لا يوجد مالك مرتبط بهذا البلاغ لتنفيذ الإيقاف',
          });
        }
        const until = new Date(
          now.getTime() + (dto.suspendDays as number) * 24 * 60 * 60 * 1000,
        ).toISOString();
        const outcome = await this.adminUsersService.suspendUserInTransaction(
          tx,
          admin,
          report.targetOwnerId,
          { reason: formatAuditReason(trimmedNote), until },
          ip,
          userAgent,
          { maxDays: 365 },
        );
        if (outcome.postCommit) {
          postCommitTasks.push(outcome.postCommit);
        }
      } else if (dto.action === ReportResolutionAction.BAN_OWNER) {
        if (!report.targetOwnerId) {
          throw new BadRequestException({
            statusCode: 400,
            code: 'TARGET_OWNER_MISSING',
            message: 'لا يوجد مالك مرتبط بهذا البلاغ لتنفيذ الحظر',
          });
        }
        const outcome = await this.adminUsersService.banUserInTransaction(
          tx,
          admin,
          report.targetOwnerId,
          { reason: formatAuditReason(trimmedNote) },
          ip,
          userAgent,
        );
        if (outcome.postCommit) {
          postCommitTasks.push(outcome.postCommit);
        }
      }

      await this.adminAuditService.record(tx, {
        adminId: admin.sub,
        action: REPORT_RESOLVE,
        targetType: 'Report',
        targetId: report.id,
        beforeState: {
          status: report.status,
          targetType: report.targetType,
          targetId: report.targetId,
        },
        afterState: {
          status: nextStatus,
          action: dto.action,
          closedCount: updatedBatch.count,
          suspendDays: dto.suspendDays ?? null,
        },
        reason: formatAuditReason(trimmedNote),
        ipAddress: ip,
        userAgent,
      });

      return {
        reportId: report.id,
        targetType: report.targetType,
        targetId: report.targetId,
        action: dto.action,
        status: nextStatus,
        closedCount: updatedBatch.count,
        resolvedAt: now,
      };
    });

    for (const task of postCommitTasks) {
      await task();
    }

    return response;
  }

  /* ══════════════════════════════════════════════════════════════
     3. LISTING HIDE / RESTORE
     ══════════════════════════════════════════════════════════════ */

  async hideListing(
    admin: JwtPayload,
    modelParam: string,
    id: string,
    dto: ModerationReasonDto,
    ip?: string,
    userAgent?: string,
  ): Promise<AdminListingModerationResponse> {
    const model = this.assertValidListingModel(modelParam);
    const trimmedReason = dto.reason.trim();

    const outcome = await this.prisma.$transaction((tx) =>
      this.hideListingInTransaction(tx, model, id, admin, trimmedReason, ip, userAgent),
    );

    if (outcome.postCommit) {
      await outcome.postCommit();
    }

    return outcome.result;
  }

  async restoreListing(
    admin: JwtPayload,
    modelParam: string,
    id: string,
    dto: ModerationReasonDto,
    ip?: string,
    userAgent?: string,
  ): Promise<AdminListingModerationResponse> {
    const model = this.assertValidListingModel(modelParam);
    const trimmedReason = dto.reason.trim();

    const outcome = await this.prisma.$transaction((tx) =>
      this.restoreListingInTransaction(tx, model, id, admin, trimmedReason, ip, userAgent),
    );

    if (outcome.postCommit) {
      await outcome.postCommit();
    }

    return outcome.result;
  }

  private async hideListingInTransaction(
    tx: Prisma.TransactionClient,
    model: ModeratableListingModel,
    id: string,
    admin: JwtPayload,
    reason: string,
    ip?: string,
    userAgent?: string,
  ): Promise<{ result: AdminListingModerationResponse; postCommit?: () => Promise<void> }> {
    const current = await this.findListingRecord(tx, model, id);
    if (!current) {
      throw new NotFoundException('الإعلان غير موجود');
    }

    if (current.hiddenByModeration) {
      return {
        result: {
          id: current.id,
          model,
          hiddenByModeration: true,
          moderationReason: current.moderationReason,
          moderatedAt: current.moderatedAt,
          moderatedById: current.moderatedById,
          alreadyInState: true,
        },
      };
    }

    const now = new Date();
    const updated = await this.updateListingModeration(tx, model, id, {
      hiddenByModeration: true,
      moderationReason: reason,
      moderatedAt: now,
      moderatedById: admin.sub,
    });

    const entityType = MODEL_TO_ENTITY_TYPE[model];
    await tx.outboxEvent.create({
      data: {
        entityType,
        entityId: id,
        action: 'DELETE',
      },
    });

    await this.adminAuditService.record(tx, {
      adminId: admin.sub,
      action: LISTING_MODERATION_HIDE,
      targetType: entityType,
      targetId: id,
      beforeState: {
        hiddenByModeration: current.hiddenByModeration,
        moderationReason: current.moderationReason,
      },
      afterState: {
        hiddenByModeration: true,
        moderationReason: reason,
      },
      reason: formatAuditReason(reason),
      ipAddress: ip,
      userAgent,
    });

    return {
      result: {
        id: updated.id,
        model,
        hiddenByModeration: true,
        moderationReason: updated.moderationReason,
        moderatedAt: updated.moderatedAt,
        moderatedById: updated.moderatedById,
        alreadyInState: false,
      },
      postCommit: async () => {
        await this.invalidateListingCaches(model, id);
        await this.notifyOwnerSafe({
          userId: current.ownerId,
          title: 'تم إخفاء إعلانك بواسطة الإدارة',
          body: `تم إخفاء إعلانك "${current.title}" بواسطة الإدارة. السبب: ${reason}`,
          data: {
            entityType,
            entityId: id,
            model,
            moderationAction: 'HIDE',
            moderationReason: reason,
          },
        });
      },
    };
  }

  private async restoreListingInTransaction(
    tx: Prisma.TransactionClient,
    model: ModeratableListingModel,
    id: string,
    admin: JwtPayload,
    reason: string,
    ip?: string,
    userAgent?: string,
  ): Promise<{ result: AdminListingModerationResponse; postCommit?: () => Promise<void> }> {
    const current = await this.findListingRecord(tx, model, id);
    if (!current) {
      throw new NotFoundException('الإعلان غير موجود');
    }

    if (!current.hiddenByModeration) {
      return {
        result: {
          id: current.id,
          model,
          hiddenByModeration: false,
          moderationReason: current.moderationReason,
          moderatedAt: current.moderatedAt,
          moderatedById: current.moderatedById,
          alreadyInState: true,
        },
      };
    }

    const updated = await this.updateListingModeration(tx, model, id, {
      hiddenByModeration: false,
      moderationReason: null,
      moderatedAt: null,
      moderatedById: null,
    });

    const entityType = MODEL_TO_ENTITY_TYPE[model];
    await tx.outboxEvent.create({
      data: {
        entityType,
        entityId: id,
        action: 'UPSERT',
      },
    });

    await this.adminAuditService.record(tx, {
      adminId: admin.sub,
      action: LISTING_MODERATION_RESTORE,
      targetType: entityType,
      targetId: id,
      beforeState: {
        hiddenByModeration: current.hiddenByModeration,
        moderationReason: current.moderationReason,
      },
      afterState: {
        hiddenByModeration: false,
        moderationReason: null,
      },
      reason: formatAuditReason(reason),
      ipAddress: ip,
      userAgent,
    });

    return {
      result: {
        id: updated.id,
        model,
        hiddenByModeration: false,
        moderationReason: null,
        moderatedAt: null,
        moderatedById: null,
        alreadyInState: false,
      },
      postCommit: async () => {
        await this.invalidateListingCaches(model, id);
        await this.notifyOwnerSafe({
          userId: current.ownerId,
          title: 'تمت إعادة نشر إعلانك بواسطة الإدارة',
          body: `تمت إعادة إظهار إعلانك "${current.title}" بواسطة الإدارة.`,
          data: {
            entityType,
            entityId: id,
            model,
            moderationAction: 'RESTORE',
          },
        });
      },
    };
  }

  /* ══════════════════════════════════════════════════════════════
     4. MESSAGE HIDE
     ══════════════════════════════════════════════════════════════ */

  async hideMessage(
    admin: JwtPayload,
    id: string,
    dto: ModerationReasonDto,
    ip?: string,
    userAgent?: string,
  ): Promise<AdminMessageHideResponse> {
    const trimmedReason = dto.reason.trim();
    const outcome = await this.prisma.$transaction((tx) =>
      this.hideMessageInTransaction(tx, id, admin, trimmedReason, ip, userAgent),
    );

    if (outcome.postCommit) {
      await outcome.postCommit();
    }

    return outcome.result;
  }

  private async hideMessageInTransaction(
    tx: Prisma.TransactionClient,
    id: string,
    admin: JwtPayload,
    reason: string,
    ip?: string,
    userAgent?: string,
  ): Promise<{ result: AdminMessageHideResponse; postCommit?: () => Promise<void> }> {
    const message = await tx.message.findUnique({
      where: { id },
      select: {
        id: true,
        conversationId: true,
        isDeleted: true,
        moderatedAt: true,
      },
    });

    if (!message) {
      throw new NotFoundException('الرسالة غير موجودة');
    }

    if (message.isDeleted && message.moderatedAt) {
      return {
        result: {
          id: message.id,
          conversationId: message.conversationId,
          isDeleted: true,
          moderatedAt: message.moderatedAt,
          alreadyInState: true,
        },
      };
    }

    const now = new Date();
    const updated = await tx.message.update({
      where: { id },
      data: {
        isDeleted: true,
        moderatedAt: now,
      },
      select: {
        id: true,
        conversationId: true,
        isDeleted: true,
        moderatedAt: true,
      },
    });

    await this.adminAuditService.record(tx, {
      adminId: admin.sub,
      action: MESSAGE_MODERATION_HIDE,
      targetType: 'Message',
      targetId: id,
      beforeState: {
        isDeleted: message.isDeleted,
        moderatedAt: message.moderatedAt,
      },
      afterState: {
        isDeleted: updated.isDeleted,
        moderatedAt: updated.moderatedAt,
      },
      reason: formatAuditReason(reason),
      ipAddress: ip,
      userAgent,
    });

    return {
      result: {
        id: updated.id,
        conversationId: updated.conversationId,
        isDeleted: updated.isDeleted,
        moderatedAt: updated.moderatedAt,
        alreadyInState: false,
      },
      postCommit: async () => {
        this.events?.emit(CHAT_EVENTS.MESSAGE_DELETED, {
          messageId: updated.id,
          conversationId: updated.conversationId,
        });
      },
    };
  }

  /* ══════════════════════════════════════════════════════════════
     5. REVIEW HIDE / RESTORE
     ══════════════════════════════════════════════════════════════ */

  async hideReview(
    admin: JwtPayload,
    id: string,
    dto: ModerationReasonDto,
    ip?: string,
    userAgent?: string,
  ): Promise<AdminReviewModerationResponse> {
    return this.prisma.$transaction((tx) =>
      this.setReviewModerationInTransaction(tx, id, true, admin, dto.reason.trim(), ip, userAgent),
    );
  }

  async restoreReview(
    admin: JwtPayload,
    id: string,
    dto: ModerationReasonDto,
    ip?: string,
    userAgent?: string,
  ): Promise<AdminReviewModerationResponse> {
    return this.prisma.$transaction((tx) =>
      this.setReviewModerationInTransaction(tx, id, false, admin, dto.reason.trim(), ip, userAgent),
    );
  }

  private async setReviewModerationInTransaction(
    tx: Prisma.TransactionClient,
    id: string,
    hide: boolean,
    admin: JwtPayload,
    reason: string,
    ip?: string,
    userAgent?: string,
  ): Promise<AdminReviewModerationResponse> {
    const review = await tx.review.findUnique({
      where: { id },
      select: {
        id: true,
        revieweeId: true,
        entityType: true,
        entityId: true,
        hiddenByModeration: true,
        moderationReason: true,
        moderatedAt: true,
        moderatedById: true,
      },
    });

    if (!review) {
      throw new NotFoundException('التقييم غير موجود');
    }

    if (review.hiddenByModeration === hide) {
      return {
        id: review.id,
        hiddenByModeration: review.hiddenByModeration,
        moderationReason: review.moderationReason,
        moderatedAt: review.moderatedAt,
        moderatedById: review.moderatedById,
        alreadyInState: true,
      };
    }

    const now = new Date();
    const updated = await tx.review.update({
      where: { id },
      data: hide
        ? {
            hiddenByModeration: true,
            moderationReason: reason,
            moderatedAt: now,
            moderatedById: admin.sub,
          }
        : {
            hiddenByModeration: false,
            moderationReason: null,
            moderatedAt: null,
            moderatedById: null,
          },
      select: {
        id: true,
        hiddenByModeration: true,
        moderationReason: true,
        moderatedAt: true,
        moderatedById: true,
      },
    });

    await this.recomputeReviewAggregatesInTransaction(
      tx,
      review.revieweeId,
      review.entityType,
      review.entityId,
    );

    await this.adminAuditService.record(tx, {
      adminId: admin.sub,
      action: hide ? REVIEW_MODERATION_HIDE : REVIEW_MODERATION_RESTORE,
      targetType: 'Review',
      targetId: id,
      beforeState: {
        hiddenByModeration: review.hiddenByModeration,
        moderationReason: review.moderationReason,
      },
      afterState: {
        hiddenByModeration: updated.hiddenByModeration,
        moderationReason: updated.moderationReason,
      },
      reason: formatAuditReason(reason),
      ipAddress: ip,
      userAgent,
    });

    return {
      ...updated,
      alreadyInState: false,
    };
  }

  private async recomputeReviewAggregatesInTransaction(
    tx: Prisma.TransactionClient,
    revieweeId: string,
    entityType: string,
    entityId: string,
  ): Promise<void> {
    const userAgg = await tx.review.aggregate({
      where: { revieweeId, hiddenByModeration: false },
      _avg: { rating: true },
      _count: true,
    });

    await tx.user.update({
      where: { id: revieweeId },
      data: {
        averageRating: userAgg._avg.rating ? Math.round(userAgg._avg.rating * 10) / 10 : null,
        reviewCount: userAgg._count,
      },
    });

    if (entityType === ENTITY_TYPES.DRIVER_PROFILE) {
      const agg = await tx.review.aggregate({
        where: { entityType: 'DRIVER_PROFILE', entityId, hiddenByModeration: false },
        _avg: { rating: true },
        _count: true,
      });
      await tx.driverProfile.update({
        where: { id: entityId },
        data: {
          averageRating: agg._avg.rating ? Math.round(agg._avg.rating * 10) / 10 : null,
          reviewCount: agg._count,
        },
      });
    } else if (entityType === ENTITY_TYPES.EMPLOYER_PROFILE) {
      const agg = await tx.review.aggregate({
        where: { entityType: 'EMPLOYER_PROFILE', entityId, hiddenByModeration: false },
        _avg: { rating: true },
        _count: true,
      });
      await tx.employerProfile.update({
        where: { id: entityId },
        data: {
          averageRating: agg._avg.rating ? Math.round(agg._avg.rating * 10) / 10 : null,
          reviewCount: agg._count,
        },
      });
    } else if (entityType === ENTITY_TYPES.CARRIER_PROFILE) {
      const agg = await tx.review.aggregate({
        where: { entityType: 'CARRIER_PROFILE', entityId, hiddenByModeration: false },
        _avg: { rating: true },
        _count: true,
      });
      await tx.carrierProfile.update({
        where: { id: entityId },
        data: {
          averageRating: agg._avg.rating ? Math.round(agg._avg.rating * 10) / 10 : 0,
          reviewCount: agg._count,
        },
      });
    }
  }

  /* ══════════════════════════════════════════════════════════════
     6. BANNED TERMS (ADMIN ONLY)
     ══════════════════════════════════════════════════════════════ */

  async listBannedTerms(query: QueryBannedTermsDto): Promise<{
    items: AdminBannedTermItem[];
    meta: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 50, 100);
    const skip = (page - 1) * limit;

    const where: Prisma.BannedTermWhereInput = {};
    if (query.severity) {
      where.severity = query.severity;
    }

    const [items, total] = await Promise.all([
      this.prisma.bannedTerm.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
        select: {
          id: true,
          term: true,
          normalized: true,
          severity: true,
          createdById: true,
          createdAt: true,
        },
      }),
      this.prisma.bannedTerm.count({ where }),
    ]);

    return {
      items,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async addBannedTerm(
    admin: JwtPayload,
    dto: CreateBannedTermDto,
    ip?: string,
    userAgent?: string,
  ): Promise<AdminBannedTermItem> {
    const rawTerm = dto.term.trim();
    const normalized = normalizeArabicText(rawTerm);
    if (!normalized) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'INVALID_BANNED_TERM',
        message: 'الكلمة غير صالحة بعد التطبيع',
      });
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.bannedTerm.findUnique({
        where: { normalized },
        select: { id: true },
      });
      if (existing) {
        throw new ConflictException({
          statusCode: 409,
          code: 'BANNED_TERM_EXISTS',
          message: 'هذه الكلمة موجودة مسبقاً في قائمة الحظر',
        });
      }

      let row: AdminBannedTermItem;
      try {
        row = await tx.bannedTerm.create({
          data: {
            term: rawTerm,
            normalized,
            severity: dto.severity,
            createdById: admin.sub,
          },
          select: {
            id: true,
            term: true,
            normalized: true,
            severity: true,
            createdById: true,
            createdAt: true,
          },
        });
      } catch (err) {
        if (isPrismaUniqueError(err)) {
          throw new ConflictException({
            statusCode: 409,
            code: 'BANNED_TERM_EXISTS',
            message: 'هذه الكلمة موجودة مسبقاً في قائمة الحظر',
          });
        }
        throw err;
      }

      await this.adminAuditService.record(tx, {
        adminId: admin.sub,
        action: BANNED_TERM_ADD,
        targetType: 'BannedTerm',
        targetId: row.id,
        afterState: {
          severity: row.severity,
          termLength: row.normalized.length,
        },
        reason: `Added banned term (${row.severity})`,
        ipAddress: ip,
        userAgent,
      });

      return row;
    });

    this.events?.emit(BANNED_TERMS_CHANGED_EVENT, { action: 'add', id: created.id });
    return created;
  }

  async deleteBannedTerm(
    admin: JwtPayload,
    id: string,
    ip?: string,
    userAgent?: string,
  ): Promise<{ id: string; deleted: true }> {
    const deleted = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.bannedTerm.findUnique({
        where: { id },
        select: { id: true, severity: true, normalized: true },
      });

      if (!existing) {
        throw new NotFoundException('الكلمة غير موجودة في قائمة الحظر');
      }

      await tx.bannedTerm.delete({ where: { id } });

      await this.adminAuditService.record(tx, {
        adminId: admin.sub,
        action: BANNED_TERM_DELETE,
        targetType: 'BannedTerm',
        targetId: id,
        beforeState: {
          severity: existing.severity,
          termLength: existing.normalized.length,
        },
        reason: `Deleted banned term (${existing.severity})`,
        ipAddress: ip,
        userAgent,
      });

      return { id, deleted: true as const };
    });

    this.events?.emit(BANNED_TERMS_CHANGED_EVENT, { action: 'delete', id });
    return deleted;
  }

  /* ══════════════════════════════════════════════════════════════
     7. INTERNAL HELPERS
     ══════════════════════════════════════════════════════════════ */

  private assertValidListingModel(modelParam: string): ModeratableListingModel {
    if (!isModeratableListingModel(modelParam)) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'INVALID_LISTING_MODEL',
        message: 'نوع الإعلان غير مدعوم',
      });
    }
    return modelParam;
  }

  private async findListingRecord(
    tx: Prisma.TransactionClient,
    model: ModeratableListingModel,
    id: string,
  ): Promise<ListingModerationRecord | null> {
    switch (model) {
      case 'listing': {
        const row = await tx.listing.findUnique({
          where: { id },
          select: {
            id: true,
            sellerId: true,
            title: true,
            hiddenByModeration: true,
            moderationReason: true,
            moderatedAt: true,
            moderatedById: true,
          },
        });
        return row
          ? {
              id: row.id,
              ownerId: row.sellerId,
              title: row.title,
              hiddenByModeration: row.hiddenByModeration,
              moderationReason: row.moderationReason,
              moderatedAt: row.moderatedAt,
              moderatedById: row.moderatedById,
            }
          : null;
      }
      case 'busListing': {
        const row = await tx.busListing.findUnique({
          where: { id },
          select: {
            id: true,
            userId: true,
            title: true,
            hiddenByModeration: true,
            moderationReason: true,
            moderatedAt: true,
            moderatedById: true,
          },
        });
        return row
          ? {
              id: row.id,
              ownerId: row.userId,
              title: row.title,
              hiddenByModeration: row.hiddenByModeration,
              moderationReason: row.moderationReason,
              moderatedAt: row.moderatedAt,
              moderatedById: row.moderatedById,
            }
          : null;
      }
      case 'equipmentListing': {
        const row = await tx.equipmentListing.findUnique({
          where: { id },
          select: {
            id: true,
            userId: true,
            title: true,
            hiddenByModeration: true,
            moderationReason: true,
            moderatedAt: true,
            moderatedById: true,
          },
        });
        return row
          ? {
              id: row.id,
              ownerId: row.userId,
              title: row.title,
              hiddenByModeration: row.hiddenByModeration,
              moderationReason: row.moderationReason,
              moderatedAt: row.moderatedAt,
              moderatedById: row.moderatedById,
            }
          : null;
      }
      case 'operatorListing': {
        const row = await tx.operatorListing.findUnique({
          where: { id },
          select: {
            id: true,
            userId: true,
            title: true,
            hiddenByModeration: true,
            moderationReason: true,
            moderatedAt: true,
            moderatedById: true,
          },
        });
        return row
          ? {
              id: row.id,
              ownerId: row.userId,
              title: row.title,
              hiddenByModeration: row.hiddenByModeration,
              moderationReason: row.moderationReason,
              moderatedAt: row.moderatedAt,
              moderatedById: row.moderatedById,
            }
          : null;
      }
      case 'sparePart': {
        const row = await tx.sparePart.findUnique({
          where: { id },
          select: {
            id: true,
            sellerId: true,
            title: true,
            hiddenByModeration: true,
            moderationReason: true,
            moderatedAt: true,
            moderatedById: true,
          },
        });
        return row
          ? {
              id: row.id,
              ownerId: row.sellerId,
              title: row.title,
              hiddenByModeration: row.hiddenByModeration,
              moderationReason: row.moderationReason,
              moderatedAt: row.moderatedAt,
              moderatedById: row.moderatedById,
            }
          : null;
      }
      case 'carService': {
        const row = await tx.carService.findUnique({
          where: { id },
          select: {
            id: true,
            userId: true,
            title: true,
            hiddenByModeration: true,
            moderationReason: true,
            moderatedAt: true,
            moderatedById: true,
          },
        });
        return row
          ? {
              id: row.id,
              ownerId: row.userId,
              title: row.title,
              hiddenByModeration: row.hiddenByModeration,
              moderationReason: row.moderationReason,
              moderatedAt: row.moderatedAt,
              moderatedById: row.moderatedById,
            }
          : null;
      }
    }
  }

  private async updateListingModeration(
    tx: Prisma.TransactionClient,
    model: ModeratableListingModel,
    id: string,
    data: {
      hiddenByModeration: boolean;
      moderationReason: string | null;
      moderatedAt: Date | null;
      moderatedById: string | null;
    },
  ): Promise<{
    id: string;
    hiddenByModeration: boolean;
    moderationReason: string | null;
    moderatedAt: Date | null;
    moderatedById: string | null;
  }> {
    const select = {
      id: true,
      hiddenByModeration: true,
      moderationReason: true,
      moderatedAt: true,
      moderatedById: true,
    } as const;

    switch (model) {
      case 'listing':
        return tx.listing.update({ where: { id }, data, select });
      case 'busListing':
        return tx.busListing.update({ where: { id }, data, select });
      case 'equipmentListing':
        return tx.equipmentListing.update({ where: { id }, data, select });
      case 'operatorListing':
        return tx.operatorListing.update({ where: { id }, data, select });
      case 'sparePart':
        return tx.sparePart.update({ where: { id }, data, select });
      case 'carService':
        return tx.carService.update({ where: { id }, data, select });
    }
  }

  private async invalidateListingCaches(
    model: ModeratableListingModel,
    id: string,
  ): Promise<void> {
    if (!this.redis) return;
    try {
      switch (model) {
        case 'listing':
          await this.redis.del(`listing:${id}`);
          await this.redis.delPattern('listings:*');
          break;
        case 'busListing':
          await this.redis.del(`bus:detail:${id}`);
          await this.redis.delPattern('bus:list:*');
          await this.redis.delPattern('bus:similar:*');
          break;
        case 'carService':
          await this.redis.del(`service:detail:${id}`);
          await this.redis.delPattern('service:list:*');
          await this.redis.delPattern('service:similar:*');
          break;
        case 'equipmentListing':
          await this.redis.delPattern('equipment:*');
          break;
        case 'operatorListing':
          await this.redis.delPattern('operator:*');
          break;
        case 'sparePart':
          await this.redis.delPattern('parts:*');
          break;
      }
    } catch (err) {
      this.logger.warn(
        `Cache invalidation failed for ${model}:${id}: ${(err as Error)?.message ?? String(err)}`,
      );
    }
  }

  private async notifyOwnerSafe(input: {
    userId: string;
    title: string;
    body: string;
    data: Record<string, unknown>;
  }): Promise<void> {
    try {
      await this.notificationsService.create({
        type: NotificationType.SYSTEM,
        title: input.title,
        body: input.body,
        userId: input.userId,
        data: input.data,
      });
    } catch (err) {
      this.logger.warn(
        `Failed to notify owner ${input.userId}: ${(err as Error)?.message ?? String(err)}`,
      );
    }
  }

  private formatMaskedOwner(
    user: {
      id: string;
      displayName: string | null;
      username: string;
      phone: string | null;
      email: string | null;
    } | null,
  ): AdminTargetOwnerSummary | null {
    if (!user) return null;
    return {
      id: user.id,
      displayName: user.displayName,
      username: user.username,
      phone: maskPhone(user.phone),
      email: maskEmail(user.email),
    };
  }

  private async buildTargetPreview(
    targetType: ReportTargetType,
    targetId: string,
    targetModel: string | null,
    targetOwnerId: string | null,
  ): Promise<AdminTargetPreview> {
    const ownerSelect = {
      id: true,
      displayName: true,
      username: true,
      phone: true,
      email: true,
    } as const;

    if (targetType === ReportTargetType.LISTING && targetModel && isModeratableListingModel(targetModel)) {
      switch (targetModel) {
        case 'listing': {
          const row = await this.prisma.listing.findUnique({
            where: { id: targetId },
            select: {
              title: true,
              hiddenByModeration: true,
              images: { orderBy: { order: 'asc' }, take: 1, select: { url: true } },
              seller: { select: ownerSelect },
            },
          });
          if (!row) return { exists: false, title: null, firstImage: null, owner: null };
          return {
            exists: true,
            title: row.title,
            firstImage: row.images[0]?.url ?? null,
            hiddenByModeration: row.hiddenByModeration,
            owner: this.formatMaskedOwner(row.seller),
          };
        }
        case 'busListing': {
          const row = await this.prisma.busListing.findUnique({
            where: { id: targetId },
            select: {
              title: true,
              hiddenByModeration: true,
              images: { orderBy: { order: 'asc' }, take: 1, select: { url: true } },
              user: { select: ownerSelect },
            },
          });
          if (!row) return { exists: false, title: null, firstImage: null, owner: null };
          return {
            exists: true,
            title: row.title,
            firstImage: row.images[0]?.url ?? null,
            hiddenByModeration: row.hiddenByModeration,
            owner: this.formatMaskedOwner(row.user),
          };
        }
        case 'equipmentListing': {
          const row = await this.prisma.equipmentListing.findUnique({
            where: { id: targetId },
            select: {
              title: true,
              hiddenByModeration: true,
              images: { orderBy: { order: 'asc' }, take: 1, select: { url: true } },
              user: { select: ownerSelect },
            },
          });
          if (!row) return { exists: false, title: null, firstImage: null, owner: null };
          return {
            exists: true,
            title: row.title,
            firstImage: row.images[0]?.url ?? null,
            hiddenByModeration: row.hiddenByModeration,
            owner: this.formatMaskedOwner(row.user),
          };
        }
        case 'operatorListing': {
          const row = await this.prisma.operatorListing.findUnique({
            where: { id: targetId },
            select: {
              title: true,
              hiddenByModeration: true,
              profileImageUrl: true,
              user: { select: ownerSelect },
            },
          });
          if (!row) return { exists: false, title: null, firstImage: null, owner: null };
          return {
            exists: true,
            title: row.title,
            firstImage: row.profileImageUrl ?? null,
            hiddenByModeration: row.hiddenByModeration,
            owner: this.formatMaskedOwner(row.user),
          };
        }
        case 'sparePart': {
          const row = await this.prisma.sparePart.findUnique({
            where: { id: targetId },
            select: {
              title: true,
              hiddenByModeration: true,
              images: { orderBy: { order: 'asc' }, take: 1, select: { url: true } },
              seller: { select: ownerSelect },
            },
          });
          if (!row) return { exists: false, title: null, firstImage: null, owner: null };
          return {
            exists: true,
            title: row.title,
            firstImage: row.images[0]?.url ?? null,
            hiddenByModeration: row.hiddenByModeration,
            owner: this.formatMaskedOwner(row.seller),
          };
        }
        case 'carService': {
          const row = await this.prisma.carService.findUnique({
            where: { id: targetId },
            select: {
              title: true,
              hiddenByModeration: true,
              images: { orderBy: { order: 'asc' }, take: 1, select: { url: true } },
              user: { select: ownerSelect },
            },
          });
          if (!row) return { exists: false, title: null, firstImage: null, owner: null };
          return {
            exists: true,
            title: row.title,
            firstImage: row.images[0]?.url ?? null,
            hiddenByModeration: row.hiddenByModeration,
            owner: this.formatMaskedOwner(row.user),
          };
        }
      }
    }

    if (targetType === ReportTargetType.USER) {
      const user = await this.prisma.user.findUnique({
        where: { id: targetId },
        select: {
          ...ownerSelect,
          avatarUrl: true,
        },
      });
      if (!user) return { exists: false, title: null, firstImage: null, owner: null };
      return {
        exists: true,
        title: user.displayName ?? user.username,
        firstImage: user.avatarUrl ?? null,
        owner: this.formatMaskedOwner(user),
      };
    }

    if (targetType === ReportTargetType.MESSAGE) {
      const msg = await this.prisma.message.findUnique({
        where: { id: targetId },
        select: {
          content: true,
          mediaUrl: true,
          isDeleted: true,
          sender: { select: ownerSelect },
        },
      });
      if (!msg) return { exists: false, title: null, firstImage: null, owner: null };
      return {
        exists: true,
        title: msg.content ? msg.content.slice(0, 120) : null,
        firstImage: msg.mediaUrl ?? null,
        isDeleted: msg.isDeleted,
        owner: this.formatMaskedOwner(msg.sender),
      };
    }

    if (targetType === ReportTargetType.REVIEW) {
      const review = await this.prisma.review.findUnique({
        where: { id: targetId },
        select: {
          comment: true,
          rating: true,
          hiddenByModeration: true,
          reviewer: { select: ownerSelect },
        },
      });
      if (!review) return { exists: false, title: null, firstImage: null, owner: null };
      return {
        exists: true,
        title: review.comment ? review.comment.slice(0, 120) : `Rating ${review.rating}/5`,
        firstImage: null,
        hiddenByModeration: review.hiddenByModeration,
        owner: this.formatMaskedOwner(review.reviewer),
      };
    }

    const fallbackOwner = targetOwnerId
      ? await this.prisma.user.findUnique({ where: { id: targetOwnerId }, select: ownerSelect })
      : null;

    return {
      exists: false,
      title: null,
      firstImage: null,
      owner: this.formatMaskedOwner(fallbackOwner),
    };
  }
}
