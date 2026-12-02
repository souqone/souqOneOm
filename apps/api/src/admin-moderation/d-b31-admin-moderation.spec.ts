import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ExecutionContext,
  ForbiddenException,
  ValidationPipe,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  BannedTermSeverity,
  ReportReason,
  ReportSource,
  ReportStatus,
  ReportTargetType,
} from '@prisma/client';
import { RolesGuard } from '../common/guards/roles.guard';
import { ROLES_KEY } from '../common/decorators/roles.decorator';
import { EXPOSE_PHONE_KEY } from '../common/decorators/expose-phone.decorator';
import { normalizeArabicText } from '../common/utils/normalize-arabic-text.util';
import {
  stripModerationFields,
  stripModerationFieldsIfPublic,
} from '../common/public-visibility';
import { CHAT_EVENTS } from '../chat/chat.events';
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
import { AdminModerationController } from './admin-moderation.controller';
import { AdminModerationService } from './admin-moderation.service';
import { ReportResolutionAction } from './admin-moderation.types';
import { QueryAdminReportsDto } from './dto/query-admin-reports.dto';
import { ResolveReportDto } from './dto/resolve-report.dto';
import { ModerationReasonDto } from './dto/moderation-reason.dto';
import { CreateBannedTermDto } from './dto/create-banned-term.dto';
import type { JwtPayload } from '../auth/auth.types';

const ADMIN_USER: JwtPayload = { sub: 'admin-1', username: 'admin1', role: 'ADMIN', email: 'admin@example.test' };
const MOD_USER: JwtPayload = { sub: 'mod-1', username: 'mod1', role: 'MODERATOR', email: 'mod@example.test' };
const REGULAR_USER: JwtPayload = { sub: 'user-1', username: 'user1', role: 'USER', email: 'user@example.test' };

function makeExecContext(
  handlerName: keyof AdminModerationController,
  user: JwtPayload,
): ExecutionContext {
  const handler = AdminModerationController.prototype[handlerName];
  return {
    getHandler: () => handler,
    getClass: () => AdminModerationController,
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('D-B31: Admin Moderation Routes, Roles, Audit, Visibility & Normalizer', () => {
  /* ──────────────────────────────────────────────────────────────
     1. normalizeArabicText
     ────────────────────────────────────────────────────────────── */
  describe('normalizeArabicText', () => {
    it('applies exact normalization steps in order', () => {
      // Lowercase + leetspeak + repeat > 2 => ONE
      expect(normalizeArabicText('T3$T B@@@D W000RD1')).toBe('test bad wordi');
      // Tashkeel + tatweel + zero-width + Arabic letter unification (4 alefs collapse to 1)
      expect(normalizeArabicText('أِإآٱـ\u200Bىةؤئ')).toBe('ايهوي');
      expect(normalizeArabicText('أإ')).toBe('اا');
      // Eastern Arabic digits -> Latin -> leetspeak (٠=>0=>o, ١=>1=>i, ٣=>3=>e)
      expect(normalizeArabicText('٠١٣')).toBe('oie');
      // Repeated 2 times stays 2; repeated 3+ times collapses to 1
      expect(normalizeArabicText('good')).toBe('good');
      expect(normalizeArabicText('goood')).toBe('god');
      expect(normalizeArabicText('تتتست')).toBe('تست');
    });
  });

  /* ──────────────────────────────────────────────────────────────
     2. Role Matrix, Throttle, Guards & ExposePhone Metadata
     ────────────────────────────────────────────────────────────── */
  describe('Controller security metadata & role matrix', () => {
    const reflector = new Reflector();
    const rolesGuard = new RolesGuard(reflector);

    const modAllowedHandlers: Array<keyof AdminModerationController> = [
      'getOpenCount',
      'listReports',
      'getReportDetail',
      'resolveReport',
      'hideListing',
      'restoreListing',
      'hideMessage',
      'hideReview',
      'restoreReview',
    ];

    const adminOnlyHandlers: Array<keyof AdminModerationController> = [
      'listBannedTerms',
      'addBannedTerm',
      'deleteBannedTerm',
    ];

    it('denies USER on every route', () => {
      for (const handler of [...modAllowedHandlers, ...adminOnlyHandlers]) {
        expect(rolesGuard.canActivate(makeExecContext(handler, REGULAR_USER))).toBe(false);
      }
    });

    it('allows MODERATOR on moderation routes and denies on banned-terms routes', () => {
      for (const handler of modAllowedHandlers) {
        expect(rolesGuard.canActivate(makeExecContext(handler, MOD_USER))).toBe(true);
      }
      for (const handler of adminOnlyHandlers) {
        expect(rolesGuard.canActivate(makeExecContext(handler, MOD_USER))).toBe(false);
      }
    });

    it('allows ADMIN on all routes', () => {
      for (const handler of [...modAllowedHandlers, ...adminOnlyHandlers]) {
        expect(rolesGuard.canActivate(makeExecContext(handler, ADMIN_USER))).toBe(true);
      }
    });

    it('declares class-level Throttle(20/60000), JwtAuthGuard+RolesGuard, and ExposePhone on report read routes', () => {
      const guards = Reflect.getMetadata('__guards__', AdminModerationController) as unknown[];
      expect(guards?.length).toBe(2);

      // @nestjs/throttler stores THROTTLER:LIMITdefault / THROTTLER:TTLdefault metadata keys
      const metaKeys = Reflect.getMetadataKeys(AdminModerationController);
      const limitKey = metaKeys.find((k) => String(k).includes('LIMIT'));
      const ttlKey = metaKeys.find((k) => String(k).includes('TTL'));
      expect(limitKey).toBeDefined();
      expect(ttlKey).toBeDefined();
      expect(Reflect.getMetadata(limitKey as string, AdminModerationController)).toBe(20);
      expect(Reflect.getMetadata(ttlKey as string, AdminModerationController)).toBe(60000);

      expect(Reflect.getMetadata(EXPOSE_PHONE_KEY, AdminModerationController.prototype.listReports)).toBe(true);
      expect(Reflect.getMetadata(EXPOSE_PHONE_KEY, AdminModerationController.prototype.getReportDetail)).toBe(true);
      expect(Reflect.getMetadata(ROLES_KEY, AdminModerationController.prototype.addBannedTerm)).toEqual(['ADMIN']);
    });
  });

  /* ──────────────────────────────────────────────────────────────
     3. DTO Whitelist & Validation
     ────────────────────────────────────────────────────────────── */
  describe('DTO whitelist & validation', () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    it('rejects non-whitelisted fields and limit > 50 on QueryAdminReportsDto', async () => {
      await expect(
        pipe.transform({ limit: '51' }, { type: 'query', metatype: QueryAdminReportsDto }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        pipe.transform({ extraField: 'hack' }, { type: 'query', metatype: QueryAdminReportsDto }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects non-whitelisted fields and invalid suspendDays on ResolveReportDto', async () => {
      await expect(
        pipe.transform(
          { action: 'DISMISS', note: 'ok', injected: true },
          { type: 'body', metatype: ResolveReportDto },
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        pipe.transform(
          { action: 'SUSPEND_OWNER', note: 'violation', suspendDays: 400 },
          { type: 'body', metatype: ResolveReportDto },
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects empty/oversized reason on ModerationReasonDto and unknown fields on CreateBannedTermDto', async () => {
      await expect(
        pipe.transform({ reason: '' }, { type: 'body', metatype: ModerationReasonDto }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        pipe.transform(
          { term: 'testbadword', severity: 'BLOCK', extra: 1 },
          { type: 'body', metatype: CreateBannedTermDto },
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  /* ──────────────────────────────────────────────────────────────
     4. Service Behavior: Grouping, Zero reporterId Leak, Masked PII,
        Resolve Atomicity, Rollback, Hide/Restore, Banned Terms
     ────────────────────────────────────────────────────────────── */
  describe('AdminModerationService', () => {
    function buildService() {
      const txMock = {
        report: {
          findUnique: jest.fn(),
          updateMany: jest.fn(),
        },
        listing: {
          findUnique: jest.fn(),
          update: jest.fn(),
        },
        message: {
          findUnique: jest.fn(),
          update: jest.fn(),
        },
        review: {
          findUnique: jest.fn(),
          update: jest.fn(),
          aggregate: jest.fn(),
        },
        user: {
          update: jest.fn(),
        },
        outboxEvent: {
          create: jest.fn(),
        },
        bannedTerm: {
          findUnique: jest.fn(),
          create: jest.fn(),
          delete: jest.fn(),
        },
      };

      const prismaMock = {
        report: {
          count: jest.fn(),
          findMany: jest.fn(),
          findUnique: jest.fn(),
        },
        listing: {
          findUnique: jest.fn(),
        },
        adminAuditLog: {
          findMany: jest.fn(),
        },
        bannedTerm: {
          findMany: jest.fn(),
          count: jest.fn(),
        },
        $transaction: jest.fn(async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock)),
      };

      const adminAuditMock = {
        record: jest.fn().mockResolvedValue({ id: 'audit-1' }),
      };

      const adminUsersMock = {
        suspendUserInTransaction: jest.fn(),
        banUserInTransaction: jest.fn(),
      };

      const notificationsMock = {
        create: jest.fn().mockResolvedValue({ id: 'notif-1' }),
      };

      const redisMock = {
        del: jest.fn().mockResolvedValue(undefined),
        delPattern: jest.fn().mockResolvedValue(undefined),
      };

      const eventsMock = {
        emit: jest.fn(),
      };

      const service = new AdminModerationService(
        prismaMock as never,
        adminAuditMock as never,
        adminUsersMock as never,
        notificationsMock as never,
        redisMock as never,
        eventsMock as never,
      );

      return {
        service,
        prismaMock,
        txMock,
        adminAuditMock,
        adminUsersMock,
        notificationsMock,
        redisMock,
        eventsMock,
      };
    }

    it('groups reports by target, masks owner PII, and NEVER leaks reporterId in list or detail responses', async () => {
      const { service, prismaMock } = buildService();
      const t1 = new Date('2026-12-01T10:00:00Z');
      const t2 = new Date('2026-12-01T12:00:00Z');

      prismaMock.report.findMany.mockResolvedValueOnce([
        {
          id: 'rep-2',
          source: ReportSource.USER,
          targetType: ReportTargetType.LISTING,
          targetId: 'lst-1',
          targetModel: 'listing',
          targetOwnerId: 'owner-1',
          reason: ReportReason.FRAUD,
          status: ReportStatus.OPEN,
          createdAt: t2,
        },
        {
          id: 'rep-1',
          source: ReportSource.AUTO_FILTER,
          targetType: ReportTargetType.LISTING,
          targetId: 'lst-1',
          targetModel: 'listing',
          targetOwnerId: 'owner-1',
          reason: ReportReason.FRAUD,
          status: ReportStatus.OPEN,
          createdAt: t1,
        },
      ]);

      prismaMock.listing.findUnique.mockResolvedValue({
        title: 'Toyota Camry 2022',
        hiddenByModeration: false,
        images: [{ url: 'https://cdn.example.test/camry.jpg' }],
        seller: {
          id: 'owner-1',
          displayName: 'Seller One',
          username: 'seller1',
          phone: '+96891234567',
          email: 'seller@example.test',
        },
      });

      const listRes = await service.listReports({ status: ReportStatus.OPEN, page: 1, limit: 20 });
      expect(listRes.items).toHaveLength(1);
      expect(listRes.items[0].reporterCount).toBe(2);
      expect(listRes.items[0].topReason).toBe(ReportReason.FRAUD);
      expect(listRes.items[0].firstReportedAt).toEqual(t1);
      expect(listRes.items[0].lastReportedAt).toEqual(t2);
      expect(listRes.items[0].targetPreview.owner?.phone).toBe('+968***67');
      expect(listRes.items[0].targetPreview.owner?.email).not.toBe('seller@example.test');
      expect(listRes.items[0].targetPreview.owner?.email).toContain('***@');

      const serializedList = JSON.stringify(listRes);
      expect(serializedList).not.toContain('reporterId');
      expect(serializedList).not.toContain('91234567');
      expect(serializedList).not.toContain('seller@example.test');

      // Detail check
      prismaMock.report.findUnique.mockResolvedValueOnce({
        id: 'rep-2',
        source: ReportSource.USER,
        targetType: ReportTargetType.LISTING,
        targetId: 'lst-1',
        targetModel: 'listing',
        targetOwnerId: 'owner-1',
        reason: ReportReason.FRAUD,
        details: 'suspicious price',
        status: ReportStatus.OPEN,
        resolvedById: null,
        resolvedAt: null,
        action: null,
        resolutionNote: null,
        createdAt: t2,
      });
      prismaMock.report.findMany.mockResolvedValueOnce([
        { reason: ReportReason.FRAUD, details: 'suspicious price', createdAt: t2 },
        { reason: ReportReason.FRAUD, details: null, createdAt: t1 },
      ]);
      prismaMock.report.count.mockResolvedValueOnce(3);
      prismaMock.adminAuditLog.findMany.mockResolvedValueOnce([
        {
          id: 'aud-prev',
          action: 'USER_SUSPEND',
          targetType: 'User',
          targetId: 'owner-1',
          reason: 'previous warning',
          createdAt: t1,
        },
      ]);

      const detailRes = await service.getReportDetail('rep-2');
      expect(detailRes.targetReports).toHaveLength(2);
      expect(detailRes.ownerHistory.previousReportCount).toBe(3);
      expect(detailRes.ownerHistory.previousAuditActions).toHaveLength(1);

      const serializedDetail = JSON.stringify(detailRes);
      expect(serializedDetail).not.toContain('reporterId');
      expect(serializedDetail).not.toContain('91234567');
      expect(serializedDetail).not.toContain('seller@example.test');
    });

    it('rejects BAN_OWNER for MODERATOR with 403 and already-resolved report with 409', async () => {
      const { service, txMock } = buildService();

      await expect(
        service.resolveReport(MOD_USER, 'rep-1', {
          action: ReportResolutionAction.BAN_OWNER,
          note: 'severe violation',
        }),
      ).rejects.toThrow(ForbiddenException);

      txMock.report.findUnique.mockResolvedValueOnce({
        id: 'rep-1',
        targetType: ReportTargetType.LISTING,
        targetId: 'lst-1',
        targetModel: 'listing',
        targetOwnerId: 'owner-1',
        status: ReportStatus.ACTIONED,
      });

      await expect(
        service.resolveReport(ADMIN_USER, 'rep-1', {
          action: ReportResolutionAction.DISMISS,
          note: 'duplicate resolution',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('resolves all open reports on target, hides listing + enqueues outbox DELETE + notifies owner + writes audit', async () => {
      const { service, txMock, adminAuditMock, notificationsMock } = buildService();

      txMock.report.findUnique.mockResolvedValueOnce({
        id: 'rep-1',
        targetType: ReportTargetType.LISTING,
        targetId: 'lst-1',
        targetModel: 'listing',
        targetOwnerId: 'owner-1',
        status: ReportStatus.OPEN,
      });
      txMock.report.updateMany.mockResolvedValueOnce({ count: 3 });
      txMock.listing.findUnique.mockResolvedValueOnce({
        id: 'lst-1',
        sellerId: 'owner-1',
        title: 'Test Car',
        hiddenByModeration: false,
        moderationReason: null,
        moderatedAt: null,
        moderatedById: null,
      });
      txMock.listing.update.mockResolvedValueOnce({
        id: 'lst-1',
        hiddenByModeration: true,
        moderationReason: 'counterfeit listing',
        moderatedAt: new Date(),
        moderatedById: ADMIN_USER.sub,
      });

      const res = await service.resolveReport(ADMIN_USER, 'rep-1', {
        action: ReportResolutionAction.HIDE_TARGET,
        note: 'counterfeit listing',
      });

      expect(res.closedCount).toBe(3);
      expect(res.status).toBe(ReportStatus.ACTIONED);
      expect(txMock.outboxEvent.create).toHaveBeenCalledWith({
        data: { entityType: 'LISTING', entityId: 'lst-1', action: 'DELETE' },
      });
      expect(adminAuditMock.record).toHaveBeenCalledWith(
        txMock,
        expect.objectContaining({ action: LISTING_MODERATION_HIDE, targetId: 'lst-1' }),
      );
      expect(adminAuditMock.record).toHaveBeenCalledWith(
        txMock,
        expect.objectContaining({ action: REPORT_RESOLVE, targetId: 'rep-1' }),
      );
      expect(notificationsMock.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'owner-1',
          title: 'تم إخفاء إعلانك بواسطة الإدارة',
        }),
      );
    });

    it('aborts transaction and skips post-commit side effects when a step fails mid-transaction', async () => {
      const { service, txMock, adminAuditMock, notificationsMock } = buildService();

      txMock.report.findUnique.mockResolvedValueOnce({
        id: 'rep-rollback',
        targetType: ReportTargetType.LISTING,
        targetId: 'lst-rb',
        targetModel: 'listing',
        targetOwnerId: 'owner-rb',
        status: ReportStatus.OPEN,
      });
      txMock.report.updateMany.mockResolvedValueOnce({ count: 2 });
      txMock.listing.findUnique.mockResolvedValueOnce({
        id: 'lst-rb',
        sellerId: 'owner-rb',
        title: 'Rollback Car',
        hiddenByModeration: false,
        moderationReason: null,
        moderatedAt: null,
        moderatedById: null,
      });
      txMock.listing.update.mockResolvedValueOnce({
        id: 'lst-rb',
        hiddenByModeration: true,
        moderationReason: 'bad',
        moderatedAt: new Date(),
        moderatedById: ADMIN_USER.sub,
      });
      // Simulate failure on audit write inside transaction
      adminAuditMock.record.mockRejectedValueOnce(new Error('DB_WRITE_FAILED'));

      await expect(
        service.resolveReport(ADMIN_USER, 'rep-rollback', {
          action: ReportResolutionAction.HIDE_TARGET,
          note: 'bad',
        }),
      ).rejects.toThrow('DB_WRITE_FAILED');

      // Post-commit notification must NOT run when tx fails
      expect(notificationsMock.create).not.toHaveBeenCalled();
    });

    it('restores hidden listing with outbox UPSERT, audit log, and owner notification', async () => {
      const { service, txMock, adminAuditMock, notificationsMock } = buildService();

      txMock.listing.findUnique.mockResolvedValueOnce({
        id: 'lst-2',
        sellerId: 'owner-2',
        title: 'Restored Car',
        hiddenByModeration: true,
        moderationReason: 'mistake',
        moderatedAt: new Date(),
        moderatedById: ADMIN_USER.sub,
      });
      txMock.listing.update.mockResolvedValueOnce({
        id: 'lst-2',
        hiddenByModeration: false,
        moderationReason: null,
        moderatedAt: null,
        moderatedById: null,
      });

      const res = await service.restoreListing(ADMIN_USER, 'listing', 'lst-2', {
        reason: 'verified genuine listing',
      });

      expect(res.hiddenByModeration).toBe(false);
      expect(res.alreadyInState).toBe(false);
      expect(txMock.outboxEvent.create).toHaveBeenCalledWith({
        data: { entityType: 'LISTING', entityId: 'lst-2', action: 'UPSERT' },
      });
      expect(adminAuditMock.record).toHaveBeenCalledWith(
        txMock,
        expect.objectContaining({ action: LISTING_MODERATION_RESTORE, targetId: 'lst-2' }),
      );
      expect(notificationsMock.create).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'owner-2' }),
      );
    });

    it('hides message and emits CHAT_EVENTS.MESSAGE_DELETED with audit', async () => {
      const { service, txMock, adminAuditMock, eventsMock } = buildService();

      txMock.message.findUnique.mockResolvedValueOnce({
        id: 'msg-1',
        conversationId: 'conv-1',
        isDeleted: false,
        moderatedAt: null,
      });
      txMock.message.update.mockResolvedValueOnce({
        id: 'msg-1',
        conversationId: 'conv-1',
        isDeleted: true,
        moderatedAt: new Date(),
      });

      const res = await service.hideMessage(ADMIN_USER, 'msg-1', { reason: 'abusive message' });
      expect(res.isDeleted).toBe(true);
      expect(eventsMock.emit).toHaveBeenCalledWith(CHAT_EVENTS.MESSAGE_DELETED, {
        messageId: 'msg-1',
        conversationId: 'conv-1',
      });
      expect(adminAuditMock.record).toHaveBeenCalledWith(
        txMock,
        expect.objectContaining({ action: MESSAGE_MODERATION_HIDE, targetId: 'msg-1' }),
      );
    });

    it('hides and restores review while recomputing rating aggregate excluding hidden reviews', async () => {
      const { service, txMock, adminAuditMock } = buildService();

      txMock.review.findUnique.mockResolvedValueOnce({
        id: 'rev-1',
        revieweeId: 'seller-9',
        entityType: 'LISTING',
        entityId: 'lst-9',
        hiddenByModeration: false,
        moderationReason: null,
        moderatedAt: null,
        moderatedById: null,
      });
      txMock.review.update.mockResolvedValueOnce({
        id: 'rev-1',
        hiddenByModeration: true,
        moderationReason: 'off-topic spam review',
        moderatedAt: new Date(),
        moderatedById: ADMIN_USER.sub,
      });
      txMock.review.aggregate.mockResolvedValueOnce({
        _avg: { rating: 4.5 },
        _count: 2,
      });

      await service.hideReview(ADMIN_USER, 'rev-1', { reason: 'off-topic spam review' });
      expect(txMock.review.aggregate).toHaveBeenCalledWith(
        expect.objectContaining({ where: { revieweeId: 'seller-9', hiddenByModeration: false } }),
      );
      expect(txMock.user.update).toHaveBeenCalledWith({
        where: { id: 'seller-9' },
        data: { averageRating: 4.5, reviewCount: 2 },
      });
      expect(adminAuditMock.record).toHaveBeenCalledWith(
        txMock,
        expect.objectContaining({ action: REVIEW_MODERATION_HIDE, targetId: 'rev-1' }),
      );

      // Restore
      txMock.review.findUnique.mockResolvedValueOnce({
        id: 'rev-1',
        revieweeId: 'seller-9',
        entityType: 'LISTING',
        entityId: 'lst-9',
        hiddenByModeration: true,
        moderationReason: 'off-topic spam review',
        moderatedAt: new Date(),
        moderatedById: ADMIN_USER.sub,
      });
      txMock.review.update.mockResolvedValueOnce({
        id: 'rev-1',
        hiddenByModeration: false,
        moderationReason: null,
        moderatedAt: null,
        moderatedById: null,
      });
      txMock.review.aggregate.mockResolvedValueOnce({
        _avg: { rating: 4.0 },
        _count: 3,
      });

      await service.restoreReview(ADMIN_USER, 'rev-1', { reason: 'review appealed and approved' });
      expect(adminAuditMock.record).toHaveBeenCalledWith(
        txMock,
        expect.objectContaining({ action: REVIEW_MODERATION_RESTORE, targetId: 'rev-1' }),
      );
    });

    it('adds, rejects duplicate normalized (409), and deletes banned terms using neutral placeholder only', async () => {
      const { service, txMock, adminAuditMock } = buildService();

      txMock.bannedTerm.findUnique.mockResolvedValueOnce(null);
      txMock.bannedTerm.create.mockResolvedValueOnce({
        id: 'bt-1',
        term: 'T3$tBaaaadWord',
        normalized: 'testbadword',
        severity: BannedTermSeverity.BLOCK,
        createdById: ADMIN_USER.sub,
        createdAt: new Date(),
      });

      const created = await service.addBannedTerm(ADMIN_USER, {
        term: 'T3$tBaaaadWord',
        severity: BannedTermSeverity.BLOCK,
      });
      expect(created.normalized).toBe('testbadword');
      expect(adminAuditMock.record).toHaveBeenCalledWith(
        txMock,
        expect.objectContaining({ action: BANNED_TERM_ADD, targetId: 'bt-1' }),
      );

      // Duplicate normalized => 409
      txMock.bannedTerm.findUnique.mockResolvedValueOnce({ id: 'bt-1' });
      await expect(
        service.addBannedTerm(ADMIN_USER, {
          term: 'testbadword',
          severity: BannedTermSeverity.FLAG,
        }),
      ).rejects.toThrow(ConflictException);

      // Delete
      txMock.bannedTerm.findUnique.mockResolvedValueOnce({
        id: 'bt-1',
        severity: BannedTermSeverity.BLOCK,
        normalized: 'testbadword',
      });
      const delRes = await service.deleteBannedTerm(ADMIN_USER, 'bt-1');
      expect(delRes).toEqual({ id: 'bt-1', deleted: true });
      expect(adminAuditMock.record).toHaveBeenCalledWith(
        txMock,
        expect.objectContaining({ action: BANNED_TERM_DELETE, targetId: 'bt-1' }),
      );
    });
  });

  /* ──────────────────────────────────────────────────────────────
     5. Owner-facing vs Public moderationReason Stripping
     ────────────────────────────────────────────────────────────── */
  describe('Owner-facing vs public moderationReason visibility', () => {
    const sampleListing = {
      id: 'lst-1',
      sellerId: 'owner-1',
      title: 'Hidden Listing',
      hiddenByModeration: true,
      moderationReason: 'violates policy',
      moderatedAt: new Date('2026-12-01T12:00:00Z'),
      moderatedById: 'admin-1',
    };

    it('strips moderationReason/moderatedAt/moderatedById for public list and public viewer', () => {
      const publicListCard = stripModerationFields(sampleListing);
      expect(publicListCard).not.toHaveProperty('moderationReason');
      expect(publicListCard).not.toHaveProperty('moderatedAt');
      expect(publicListCard).not.toHaveProperty('moderatedById');

      const publicDetail = stripModerationFieldsIfPublic(sampleListing, 'owner-1', {
        sub: 'stranger-1',
        role: 'USER',
      });
      expect(publicDetail).not.toHaveProperty('moderationReason');
    });

    it('preserves hiddenByModeration and moderationReason for owner and ADMIN/MODERATOR', () => {
      const ownerDetail = stripModerationFieldsIfPublic(sampleListing, 'owner-1', {
        sub: 'owner-1',
        role: 'USER',
      });
      expect(ownerDetail.hiddenByModeration).toBe(true);
      expect(ownerDetail.moderationReason).toBe('violates policy');

      const adminDetail = stripModerationFieldsIfPublic(sampleListing, 'owner-1', {
        sub: 'admin-1',
        role: 'ADMIN',
      });
      expect(adminDetail.moderationReason).toBe('violates policy');
    });
  });
});
