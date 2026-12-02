import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  NotificationType,
  ReportReason,
  ReportSource,
  ReportStatus,
  ReportTargetType,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { ExpoPushService } from '../notifications/expo-push.service';
import { MailService } from '../mail/mail.service';
import { isEntityPubliclyVisible } from '../common/public-visibility';
import { isPrismaUniqueError } from '../common/utils/prisma-error.util';
import { CreateReportDto, ReportableListingModel } from './dto/create-report.dto';

export const MAX_REPORTS_PER_24H = 20;
export const ADMIN_PUSH_COOLDOWN_SEC = 300; // 5 minutes
export const MODERATION_DIGEST_EMAIL = 'support@souqoneom.com';
export const MODERATION_DIGEST_LOCK_KEY = 'lock:moderation-reports-digest';
export const MODERATION_DIGEST_LOCK_TTL = 3300; // 55 minutes
export const MODERATION_DIGEST_LAST_AT_KEY = 'moderation:last-digest-at';
export const MODERATION_DIGEST_LAST_AT_TTL = 30 * 24 * 60 * 60; // 30 days

export const REPORT_TARGET_TYPE_AR: Readonly<Record<ReportTargetType, string>> = {
  [ReportTargetType.LISTING]: 'إعلان',
  [ReportTargetType.USER]: 'مستخدم',
  [ReportTargetType.MESSAGE]: 'رسالة',
  [ReportTargetType.REVIEW]: 'تقييم',
};

export const REPORT_REASON_AR: Readonly<Record<ReportReason, string>> = {
  [ReportReason.SCAM]: 'احتيال',
  [ReportReason.PROHIBITED_ITEM]: 'منتج محظور',
  [ReportReason.OFFENSIVE]: 'محتوى مسيء',
  [ReportReason.HARASSMENT]: 'مضايقة',
  [ReportReason.SPAM_DUPLICATE]: 'مكرر أو مزعج',
  [ReportReason.WRONG_INFO]: 'معلومات غير صحيحة',
  [ReportReason.OTHER]: 'سبب آخر',
};

export type CreateReportResult =
  | { id: string; status: ReportStatus; alreadyReported: false }
  | { alreadyReported: true };

@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);
  private readonly fallbackPushCooldown = new Map<string, number>();
  private fallbackLastDigestAt: Date | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly expoPush: ExpoPushService,
    @Optional() private readonly mailService?: MailService,
  ) {}

  async createReport(
    dto: CreateReportDto,
    reporterId: string,
  ): Promise<CreateReportResult> {
    const resolved = await this.resolveTarget(dto, reporterId);

    if (resolved.targetOwnerId === reporterId) {
      throw new BadRequestException({
        message: 'لا يمكنك الإبلاغ عن محتواك الخاص',
        code: 'SELF_REPORT',
      });
    }

    const existing = await this.prisma.report.findUnique({
      where: {
        reporterId_targetType_targetId: {
          reporterId,
          targetType: dto.targetType,
          targetId: dto.targetId,
        },
      },
      select: { id: true },
    });

    if (existing) {
      return { alreadyReported: true };
    }

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentCount = await this.prisma.report.count({
      where: {
        reporterId,
        createdAt: { gte: since },
      },
    });

    if (recentCount >= MAX_REPORTS_PER_24H) {
      throw new HttpException(
        {
          message: `لقد تجاوزت الحد اليومي للبلاغات (${MAX_REPORTS_PER_24H} بلاغاً خلال 24 ساعة)`,
          code: 'REPORT_LIMIT',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    let created: { id: string; status: ReportStatus };
    try {
      created = await this.prisma.report.create({
        data: {
          source: ReportSource.USER,
          reporterId,
          targetType: dto.targetType,
          targetId: dto.targetId,
          targetModel: resolved.targetModel,
          targetOwnerId: resolved.targetOwnerId,
          reason: dto.reason,
          details: dto.details?.trim() || null,
        },
        select: { id: true, status: true },
      });
    } catch (err) {
      if (isPrismaUniqueError(err)) {
        return { alreadyReported: true };
      }
      throw err;
    }

    await this.notifyAdminsOfNewReport(created.id, dto.targetType, dto.reason);

    return {
      id: created.id,
      status: created.status,
      alreadyReported: false,
    };
  }

  /**
   * Creates a deduplicated automatic report (source=AUTO_FILTER, reason=OFFENSIVE, reporterId=null)
   * when the content filter flags content. Keeps at most ONE OPEN auto-filter report per target.
   */
  async createAutoFilterReport(input: {
    targetType: ReportTargetType;
    targetId: string;
    targetModel?: string | null;
    targetOwnerId: string;
  }): Promise<{ created: boolean; id?: string }> {
    const existing = await this.prisma.report.findFirst({
      where: {
        source: ReportSource.AUTO_FILTER,
        status: ReportStatus.OPEN,
        targetType: input.targetType,
        targetId: input.targetId,
      },
      select: { id: true },
    });

    if (existing) {
      return { created: false, id: existing.id };
    }

    const created = await this.prisma.report.create({
      data: {
        source: ReportSource.AUTO_FILTER,
        reporterId: null,
        targetType: input.targetType,
        targetId: input.targetId,
        targetModel: input.targetModel ?? null,
        targetOwnerId: input.targetOwnerId,
        reason: ReportReason.OFFENSIVE,
        details: null,
      },
      select: { id: true },
    });

    await this.notifyAdminsOfNewReport(created.id, input.targetType, ReportReason.OFFENSIVE);

    return { created: true, id: created.id };
  }

  private async resolveTarget(
    dto: CreateReportDto,
    reporterId: string,
  ): Promise<{ targetOwnerId: string; targetModel: string | null }> {
    switch (dto.targetType) {
      case ReportTargetType.LISTING: {
        if (!dto.targetModel) {
          throw new BadRequestException({
            message: 'نوع الإعلان مطلوب عند الإبلاغ عن إعلان',
            code: 'TARGET_MODEL_REQUIRED',
          });
        }
        const ownerId = await this.loadVisibleListingOwner(dto.targetModel, dto.targetId);
        return { targetOwnerId: ownerId, targetModel: dto.targetModel };
      }

      case ReportTargetType.USER: {
        const user = await this.prisma.user.findUnique({
          where: { id: dto.targetId },
          select: { id: true, status: true, deletedAt: true },
        });
        if (!user || user.status !== 'ACTIVE' || user.deletedAt != null) {
          throw new NotFoundException('المستخدم غير موجود');
        }
        return { targetOwnerId: user.id, targetModel: null };
      }

      case ReportTargetType.MESSAGE: {
        const msg = await this.prisma.message.findUnique({
          where: { id: dto.targetId },
          select: {
            id: true,
            senderId: true,
            isDeleted: true,
            conversation: {
              select: {
                participants: {
                  where: { userId: reporterId },
                  select: { userId: true },
                },
              },
            },
          },
        });
        if (!msg || msg.isDeleted || msg.conversation.participants.length === 0) {
          throw new NotFoundException('الرسالة غير موجودة');
        }
        return { targetOwnerId: msg.senderId, targetModel: null };
      }

      case ReportTargetType.REVIEW: {
        const review = await this.prisma.review.findUnique({
          where: { id: dto.targetId },
          select: { id: true, reviewerId: true, hiddenByModeration: true },
        });
        if (!review || review.hiddenByModeration) {
          throw new NotFoundException('التقييم غير موجود');
        }
        return { targetOwnerId: review.reviewerId, targetModel: null };
      }

      default:
        throw new BadRequestException('نوع البلاغ غير صالح');
    }
  }

  private async loadVisibleListingOwner(
    model: ReportableListingModel,
    targetId: string,
  ): Promise<string> {
    switch (model) {
      case 'listing': {
        const row = await this.prisma.listing.findUnique({
          where: { id: targetId },
          select: { id: true, sellerId: true, status: true, hiddenByOwnerStatus: true, hiddenByModeration: true },
        });
        if (!row || !isEntityPubliclyVisible('listing', row)) {
          throw new NotFoundException('الإعلان غير موجود');
        }
        return row.sellerId;
      }
      case 'busListing': {
        const row = await this.prisma.busListing.findUnique({
          where: { id: targetId },
          select: { id: true, userId: true, status: true, hiddenByOwnerStatus: true, hiddenByModeration: true, deletedAt: true },
        });
        if (!row || !isEntityPubliclyVisible('busListing', row)) {
          throw new NotFoundException('الإعلان غير موجود');
        }
        return row.userId;
      }
      case 'equipmentListing': {
        const row = await this.prisma.equipmentListing.findUnique({
          where: { id: targetId },
          select: { id: true, userId: true, status: true, hiddenByOwnerStatus: true, hiddenByModeration: true, deletedAt: true },
        });
        if (!row || !isEntityPubliclyVisible('equipmentListing', row)) {
          throw new NotFoundException('الإعلان غير موجود');
        }
        return row.userId;
      }
      case 'operatorListing': {
        const row = await this.prisma.operatorListing.findUnique({
          where: { id: targetId },
          select: { id: true, userId: true, status: true, hiddenByOwnerStatus: true, hiddenByModeration: true },
        });
        if (!row || !isEntityPubliclyVisible('operatorListing', row)) {
          throw new NotFoundException('الإعلان غير موجود');
        }
        return row.userId;
      }
      case 'sparePart': {
        const row = await this.prisma.sparePart.findUnique({
          where: { id: targetId },
          select: { id: true, sellerId: true, status: true, hiddenByOwnerStatus: true, hiddenByModeration: true, deletedAt: true },
        });
        if (!row || !isEntityPubliclyVisible('sparePart', row)) {
          throw new NotFoundException('الإعلان غير موجود');
        }
        return row.sellerId;
      }
      case 'carService': {
        const row = await this.prisma.carService.findUnique({
          where: { id: targetId },
          select: { id: true, userId: true, status: true, hiddenByOwnerStatus: true, hiddenByModeration: true, deletedAt: true },
        });
        if (!row || !isEntityPubliclyVisible('carService', row)) {
          throw new NotFoundException('الإعلان غير موجود');
        }
        return row.userId;
      }
    }
  }

  /**
   * Creates an in-app Notification row for every active ADMIN/MODERATOR (unbatched),
   * and sends at most ONE Expo push per admin every 5 minutes (batched via Redis TTL).
   */
  async notifyAdminsOfNewReport(
    reportId: string,
    targetType: ReportTargetType,
    reason: string,
  ): Promise<void> {
    try {
      const admins = await this.prisma.user.findMany({
        where: {
          role: { in: [UserRole.ADMIN, UserRole.MODERATOR] },
          status: 'ACTIVE',
          deletedAt: null,
        },
        select: { id: true },
      });

      if (admins.length === 0) return;

      const openCount = await this.prisma.report.count({
        where: { status: ReportStatus.OPEN },
      });

      const targetLabel = REPORT_TARGET_TYPE_AR[targetType] ?? targetType;
      const reasonLabel = REPORT_REASON_AR[reason as ReportReason] ?? reason;

      await this.prisma.notification.createMany({
        data: admins.map((admin) => ({
          type: NotificationType.SYSTEM,
          title: 'بلاغ جديد',
          body: `تم استلام بلاغ جديد (${targetLabel} - ${reasonLabel})`,
          userId: admin.id,
          data: { reportId, targetType, reason },
        })),
      });

      const pushBody = openCount > 1 ? `${openCount} بلاغات جديدة` : 'بلاغ جديد';

      for (const admin of admins) {
        const shouldPush = await this.acquireAdminPushWindow(admin.id);
        if (!shouldPush) continue;
        try {
          await this.expoPush.sendToUser(admin.id, {
            title: 'بلاغات الإشراف',
            body: pushBody,
            data: { reportId, openCount },
          });
        } catch (err) {
          this.logger.warn(
            `Failed to send admin report push to ${admin.id}: ${(err as Error)?.message ?? String(err)}`,
          );
        }
      }
    } catch (err) {
      this.logger.warn(
        `Failed to notify admins for report ${reportId}: ${(err as Error)?.message ?? String(err)}`,
      );
    }
  }

  private async acquireAdminPushWindow(adminId: string): Promise<boolean> {
    const key = `moderation:report-push-cooldown:${adminId}`;
    if (this.redis.isReady()) {
      return this.redis.setNX(key, '1', ADMIN_PUSH_COOLDOWN_SEC);
    }

    const now = Date.now();
    const expiresAt = this.fallbackPushCooldown.get(adminId) ?? 0;
    if (expiresAt > now) {
      return false;
    }
    this.fallbackPushCooldown.set(adminId, now + ADMIN_PUSH_COOLDOWN_SEC * 1000);
    return true;
  }

  @Cron('0 * * * *')
  async sendHourlyOpenReportsDigest(): Promise<{ sent: boolean; openCount: number }> {
    if (this.redis.isReady()) {
      const acquired = await this.redis.setNX(
        MODERATION_DIGEST_LOCK_KEY,
        '1',
        MODERATION_DIGEST_LOCK_TTL,
      );
      if (!acquired) {
        return { sent: false, openCount: 0 };
      }
    }

    const lastDigestAt = await this.getLastDigestAt();
    const openCount = await this.prisma.report.count({
      where: { status: ReportStatus.OPEN },
    });

    if (openCount === 0 || !this.mailService) {
      return { sent: false, openCount };
    }

    if (lastDigestAt) {
      const newSinceLast = await this.prisma.report.count({
        where: {
          status: ReportStatus.OPEN,
          createdAt: { gt: lastDigestAt },
        },
      });
      if (newSinceLast === 0) {
        return { sent: false, openCount };
      }
    }

    const now = new Date();
    await this.mailService.sendModerationDigestEmail(MODERATION_DIGEST_EMAIL, openCount);
    await this.setLastDigestAt(now);
    return { sent: true, openCount };
  }

  private async getLastDigestAt(): Promise<Date | null> {
    if (this.redis.isReady()) {
      const raw = await this.redis.get<string>(MODERATION_DIGEST_LAST_AT_KEY);
      if (typeof raw === 'string') {
        const parsed = new Date(raw);
        if (!Number.isNaN(parsed.getTime())) {
          return parsed;
        }
      }
      return null;
    }
    return this.fallbackLastDigestAt;
  }

  private async setLastDigestAt(at: Date): Promise<void> {
    this.fallbackLastDigestAt = at;
    if (this.redis.isReady()) {
      await this.redis.set(
        MODERATION_DIGEST_LAST_AT_KEY,
        at.toISOString(),
        MODERATION_DIGEST_LAST_AT_TTL,
      );
    }
  }
}
