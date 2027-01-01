import 'reflect-metadata';
import {
  BadRequestException,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import {
  BannedTermSeverity,
  ReportReason,
  ReportSource,
  ReportStatus,
  ReportTargetType,
} from '@prisma/client';
import {
  CompiledContentFilterIndex,
  CONTENT_BLOCKED_MESSAGE,
  ContentFilterService,
} from './content-filter.service';
import { TermsAcceptedGuard } from './terms-accepted.guard';
import { ReportsService } from './reports.service';
import { CURRENT_TERMS_VERSION } from '../config/terms.config';
import { UsersService } from '../users/users.service';
import { AuthService } from '../auth/auth.service';
import { ChatService } from '../chat/chat.service';
import { ReviewsService } from '../reviews/reviews.service';
import { ListingsController } from '../listings/listings.controller';
import { BusesController } from '../buses/buses.controller';
import { EquipmentController } from '../equipment/equipment.controller';
import { OperatorsController } from '../operators/operators.controller';
import { PartsController } from '../parts/parts.controller';
import { ServicesController } from '../services/services.controller';
import { ChatController } from '../chat/chat.controller';
import { ReviewsController } from '../reviews/reviews.controller';
import { ReportsController } from './reports.controller';
import { UserBlocksController } from './user-blocks.controller';
import { UsersController } from '../users/users.controller';
import {
  ALL_ALLOWED_FIELD_ERROR_FIELDS,
  sanitizeAllowedFieldErrors,
} from '../common/pipes/validation-field-errors';
import { createTypedMock } from '../../test/helpers/mock-factory';
import { GeoService } from '../locations/geo.service';
import { mockStoredFiles } from '../../test/helpers/stored-files';

/**
 * Neutral placeholder terms ONLY — zero real banned words anywhere in the repo.
 */
const TEST_TERMS = [
  { normalized: 'testbadword', severity: BannedTermSeverity.BLOCK },
  { normalized: 'كلمهمحظوره', severity: BannedTermSeverity.BLOCK },
  { normalized: 'سعد', severity: BannedTermSeverity.BLOCK }, // 3-char word (whole-word only)
  { normalized: 'xyz', severity: BannedTermSeverity.BLOCK }, // 3-char English word (whole-word only)
  { normalized: 'testflagword', severity: BannedTermSeverity.FLAG },
];

describe('D-B32: ContentFilterService, Auto-Filter Reports, Terms Gate & Benchmark', () => {
  /* ──────────────────────────────────────────────────────────────
     1. Matching, Evasion Resistance, False Positives & D18 Numbers
     ────────────────────────────────────────────────────────────── */
  describe('CompiledContentFilterIndex matching & evasion', () => {
    const index = new CompiledContentFilterIndex(TEST_TERMS);

    it('blocks explicit placeholder terms and evasion variants (tashkeel, tatweel, repeats, dotted/spaced, Eastern digits, leetspeak)', () => {
      expect(index.check('this has testbadword inside')).toEqual({ verdict: 'BLOCK' });
      expect(index.check('نص فيه كلمهمحظوره هنا')).toEqual({ verdict: 'BLOCK' });
      // Tashkeel + tatweel + Alef/Ta-marbuta variants
      expect(index.check('كَلِمَةمَحْظُورَة')).toEqual({ verdict: 'BLOCK' });
      expect(index.check('كلمــــه محظــــوره')).toEqual({ verdict: 'BLOCK' });
      // Repeated letters (>2 collapsed to 1)
      expect(index.check('teeeestbaaaadwoooord')).toEqual({ verdict: 'BLOCK' });
      // Dotted / spaced / dashed / underscored evasion
      expect(index.check('t.e.s.t.b.a.d.w.o.r.d')).toEqual({ verdict: 'BLOCK' });
      expect(index.check('t e s t b a d w o r d')).toEqual({ verdict: 'BLOCK' });
      expect(index.check('t_e-s.t b a d w o r d')).toEqual({ verdict: 'BLOCK' });
      // Leetspeak + Eastern Arabic digits
      expect(index.check('t3$tb@dw0rd')).toEqual({ verdict: 'BLOCK' });
      expect(index.check('t٣$tb@dw٠rd')).toEqual({ verdict: 'BLOCK' });
    });

    it('does NOT false-positive on innocent Arabic/English words or numbers (D18)', () => {
      // Arabic false-positive checks (short 3-char "سعد" must not match inside "مساعدة" or "سعداء")
      expect(index.check('مساعدة فورية لصيانة السيارات في مسقط')).toEqual({ verdict: 'OK' });
      expect(index.check('سعداء بخدمتكم يوميا')).toEqual({ verdict: 'OK' });
      // English false-positive checks (short 3-char "xyz" must not match inside "axyzb")
      expect(index.check('Toyota Camry 2024 axyzb clean title')).toEqual({ verdict: 'OK' });
      expect(index.check('testing badminton championship')).toEqual({ verdict: 'OK' });
      // Numbers inside text stay allowed (D18)
      expect(index.check('سيارة تويوتا 2024 السعر 13000 ريال للتواصل 91234567')).toEqual({
        verdict: 'OK',
      });
      expect(index.check('موديل ٢٠٢٤ بسعر ٠١٣٠٠٠ ريال')).toEqual({ verdict: 'OK' });
    });

    it('returns FLAG without blocking and never exposes the matched word', () => {
      const res = index.check('this mentions testflagword softly');
      expect(res).toEqual({ verdict: 'FLAG' });
      expect(Object.keys(res)).toEqual(['verdict']);
    });

    it('micro-benchmark: compiles 10,000 terms and scans 2,000-char text within acceptable latency', () => {
      const terms10k = Array.from({ length: 10000 }, (_, i) => ({
        normalized: `placeholderterm${String(i).padStart(5, '0')}`,
        severity: i % 5 === 0 ? BannedTermSeverity.FLAG : BannedTermSeverity.BLOCK,
      }));

      const tCompileStart = performance.now();
      const bigIndex = new CompiledContentFilterIndex(terms10k);
      const compileMs = performance.now() - tCompileStart;

      const sampleChunk = 'سيارة تويوتا كامري 2024 بحالة ممتازة جدا في مسقط السعر 13000 ريال clean car ';
      const text2k = sampleChunk.repeat(Math.ceil(2000 / sampleChunk.length)).slice(0, 2000);

      const tScanStart = performance.now();
      const verdict = bigIndex.check(text2k);
      const scanMs = performance.now() - tScanStart;

      expect(verdict).toEqual({ verdict: 'OK' });
      expect(scanMs).toBeLessThan(50);
      expect(compileMs).toBeLessThan(5000);
    });
  });

  /* ──────────────────────────────────────────────────────────────
     2. ContentFilterService Caching, Invalidation, FieldErrors & Auto-Report
     ────────────────────────────────────────────────────────────── */
  describe('ContentFilterService cache, fieldErrors contract & deduplicated auto-report', () => {
    it('caches terms for 5 minutes and reloads immediately after invalidateCache()', async () => {
      const findMany = jest
        .fn()
        .mockResolvedValueOnce([{ normalized: 'testbadword', severity: BannedTermSeverity.BLOCK }])
        .mockResolvedValueOnce([
          { normalized: 'testbadword', severity: BannedTermSeverity.BLOCK },
          { normalized: 'newbadterm', severity: BannedTermSeverity.BLOCK },
        ]);

      const service = new ContentFilterService({ bannedTerm: { findMany } } as never);

      expect(await service.check('newbadterm')).toEqual({ verdict: 'OK' });
      expect(await service.check('testbadword')).toEqual({ verdict: 'BLOCK' });
      expect(findMany).toHaveBeenCalledTimes(1);

      service.invalidateCache();
      expect(await service.check('newbadterm')).toEqual({ verdict: 'BLOCK' });
      expect(findMany).toHaveBeenCalledTimes(2);
    });

    it('throws repo-standard 400 fieldErrors with CONTENT_BLOCKED preserved by sanitizeAllowedFieldErrors', async () => {
      const service = new ContentFilterService({
        bannedTerm: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ normalized: 'testbadword', severity: BannedTermSeverity.BLOCK }]),
        },
      } as never);

      let caught: unknown;
      try {
        await service.assertFieldsAllowed({
          title: 'clean title',
          description: 'contains testbadword',
          content: 'also testbadword',
        });
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(BadRequestException);
      const body = (caught as BadRequestException).getResponse() as Record<string, unknown>;
      expect(body.message).toBe(CONTENT_BLOCKED_MESSAGE);
      expect(body.fieldErrors).toEqual([
        { field: 'description', code: 'CONTENT_BLOCKED' },
        { field: 'content', code: 'CONTENT_BLOCKED' },
      ]);

      // Verify GlobalExceptionFilter sanitizer keeps these fieldErrors intact
      const sanitized = sanitizeAllowedFieldErrors(body.fieldErrors, ALL_ALLOWED_FIELD_ERROR_FIELDS);
      expect(sanitized).toEqual(body.fieldErrors);
    });

    it('creates exactly ONE deduplicated open AUTO_FILTER report on repeated FLAG hits', async () => {
      const prismaMock = {
        report: {
          findFirst: jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'rep-auto-1' }),
          create: jest.fn().mockResolvedValue({ id: 'rep-auto-1' }),
          count: jest.fn().mockResolvedValue(1),
        },
        user: { findMany: jest.fn().mockResolvedValue([]) },
        notification: { createMany: jest.fn() },
      };
      const reportsService = new ReportsService(
        prismaMock as never,
        { isReady: () => false } as never,
        { sendToUser: jest.fn() } as never,
      );

      const first = await reportsService.createAutoFilterReport({
        targetType: ReportTargetType.LISTING,
        targetId: 'lst-1',
        targetModel: 'listing',
        targetOwnerId: 'owner-1',
      });
      const second = await reportsService.createAutoFilterReport({
        targetType: ReportTargetType.LISTING,
        targetId: 'lst-1',
        targetModel: 'listing',
        targetOwnerId: 'owner-1',
      });

      expect(first).toEqual({ created: true, id: 'rep-auto-1' });
      expect(second).toEqual({ created: false, id: 'rep-auto-1' });
      expect(prismaMock.report.create).toHaveBeenCalledTimes(1);
      expect(prismaMock.report.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            source: ReportSource.AUTO_FILTER,
            reason: ReportReason.OFFENSIVE,
            reporterId: null,
            targetOwnerId: 'owner-1',
          }),
        }),
      );
    });

    it('blocks ChatService.sendMessage on BLOCK (nothing saved, no notification/emit) and auto-reports on FLAG', async () => {
      const prismaMock = {
        conversationParticipant: {
          findFirst: jest.fn().mockResolvedValue({ conversationId: 'c1', userId: 'u1', isArchived: false }),
          findMany: jest.fn().mockResolvedValue([{ conversationId: 'c1', userId: 'u2', isArchived: false }]),
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        message: {
          create: jest.fn().mockResolvedValue({ id: 'm1', content: 'testflagword', senderId: 'u1' }),
        },
        conversation: { update: jest.fn().mockResolvedValue({}) },
      };
      const eventsMock = { emit: jest.fn() };
      const notifMock = { create: jest.fn().mockResolvedValue({}) };
      const reportFlagged = jest.fn().mockResolvedValue(undefined);
      const filterService = new ContentFilterService({
        bannedTerm: {
          findMany: jest.fn().mockResolvedValue(TEST_TERMS),
        },
      } as never);
      jest.spyOn(filterService, 'reportFlaggedContent').mockImplementation(reportFlagged);

      const chatService = new ChatService(
        prismaMock as never,
        eventsMock as never,
        notifMock as never,
        mockStoredFiles(),
        undefined,
        filterService,
      );

      // BLOCK => 400, nothing saved, no push, no socket emit
      await expect(
        chatService.sendMessage('c1', { content: 'hello testbadword' } as never, 'u1'),
      ).rejects.toThrow(BadRequestException);
      expect(prismaMock.message.create).not.toHaveBeenCalled();
      expect(notifMock.create).not.toHaveBeenCalled();
      expect(eventsMock.emit).not.toHaveBeenCalled();

      // FLAG => saves normally AND auto-reports
      await chatService.sendMessage('c1', { content: 'hello testflagword' } as never, 'u1');
      expect(prismaMock.message.create).toHaveBeenCalledTimes(1);
      expect(reportFlagged).toHaveBeenCalledWith({
        targetType: ReportTargetType.MESSAGE,
        targetId: 'm1',
        targetOwnerId: 'u1',
      });
    });

    it('blocks ReviewsService.create and ReviewsService.reply on BLOCK', async () => {
      const prismaMock = {
        user: { findUnique: jest.fn().mockResolvedValue({ id: 'u2' }) },
        conversation: { findFirst: jest.fn().mockResolvedValue({ id: 'c1' }) },
        review: {
          create: jest.fn(),
          findUnique: jest.fn().mockResolvedValue({
            id: 'r1',
            revieweeId: 'u2',
            hiddenByModeration: false,
            reply: null,
          }),
        },
        reviewReply: { create: jest.fn() },
      };
      const filterService = new ContentFilterService({
        bannedTerm: { findMany: jest.fn().mockResolvedValue(TEST_TERMS) },
      } as never);

      const reviewsService = new ReviewsService(
        prismaMock as never,
        { create: jest.fn() } as never,
        undefined,
        filterService,
      );

      await expect(
        reviewsService.create(
          { entityType: 'USER', entityId: 'u2', revieweeId: 'u2', rating: 5, comment: 'testbadword' } as never,
          'u1',
        ),
      ).rejects.toThrow(BadRequestException);
      expect(prismaMock.review.create).not.toHaveBeenCalled();

      await expect(
        reviewsService.reply('r1', { body: 'testbadword reply' }, 'u2'),
      ).rejects.toThrow(BadRequestException);
      expect(prismaMock.reviewReply.create).not.toHaveBeenCalled();
    });

    it('NEVER filters Report.details when a user submits a report', async () => {
      const prismaMock = {
        user: {
          findUnique: jest.fn().mockResolvedValue({ id: 'u2', status: 'ACTIVE', deletedAt: null }),
          findMany: jest.fn().mockResolvedValue([]),
        },
        report: {
          findUnique: jest.fn().mockResolvedValue(null),
          count: jest.fn().mockResolvedValue(0),
          create: jest.fn().mockResolvedValue({ id: 'rep-1', status: ReportStatus.OPEN }),
        },
      };
      const reportsService = new ReportsService(
        prismaMock as never,
        { isReady: () => false } as never,
        { sendToUser: jest.fn() } as never,
      );

      const res = await reportsService.createReport(
        {
          targetType: ReportTargetType.USER,
          targetId: 'u2',
          reason: ReportReason.OFFENSIVE,
          details: 'User wrote testbadword in chat',
        },
        'u1',
      );
      expect(res).toEqual({ id: 'rep-1', status: ReportStatus.OPEN, alreadyReported: false });
    });
  });

  /* ──────────────────────────────────────────────────────────────
     3. Terms Gate On/Off Matrix, Guard Placement & Accept-Terms
     ────────────────────────────────────────────────────────────── */
  describe('TermsAcceptedGuard & UsersService terms endpoints', () => {
    const origEnforce = process.env.ENFORCE_TERMS_GATE;

    afterEach(() => {
      if (origEnforce === undefined) {
        delete process.env.ENFORCE_TERMS_GATE;
      } else {
        process.env.ENFORCE_TERMS_GATE = origEnforce;
      }
    });

    function makeCtx(userId?: string): ExecutionContext {
      return {
        switchToHttp: () => ({
          getRequest: () => ({ user: userId ? { sub: userId } : undefined }),
        }),
      } as unknown as ExecutionContext;
    }

    it('allows all requests when ENFORCE_TERMS_GATE is false (default)', async () => {
      delete process.env.ENFORCE_TERMS_GATE;
      const guard = new TermsAcceptedGuard({
        user: { findUnique: jest.fn().mockResolvedValue({ termsVersion: null }) },
      } as never);

      expect(await guard.canActivate(makeCtx('u1'))).toBe(true);
    });

    it('rejects missing/stale termsVersion with 403 TERMS_NOT_ACCEPTED when ENFORCE_TERMS_GATE=true', async () => {
      process.env.ENFORCE_TERMS_GATE = 'true';
      const findUnique = jest
        .fn()
        .mockResolvedValueOnce({ termsVersion: null })
        .mockResolvedValueOnce({ termsVersion: '2025-01-01' })
        .mockResolvedValueOnce({ termsVersion: CURRENT_TERMS_VERSION });

      const guard = new TermsAcceptedGuard({ user: { findUnique } } as never);

      await expect(guard.canActivate(makeCtx('u1'))).rejects.toThrow(ForbiddenException);
      try {
        await guard.canActivate(makeCtx('u1'));
        fail('Expected ForbiddenException');
      } catch (err) {
        expect((err as ForbiddenException).getResponse()).toMatchObject({
          code: 'TERMS_NOT_ACCEPTED',
        });
      }
      expect(await guard.canActivate(makeCtx('u1'))).toBe(true);
    });

    it('attaches TermsAcceptedGuard to all 9 gated endpoints and NOT to reports/blocks/accept-terms/delete-account', () => {
      const hasTermsGuard = (proto: object, method: string): boolean => {
        const guards = (Reflect.getMetadata('__guards__', (proto as Record<string, object>)[method]) ?? []) as unknown[];
        return guards.includes(TermsAcceptedGuard);
      };

      expect(hasTermsGuard(ListingsController.prototype, 'create')).toBe(true);
      expect(hasTermsGuard(BusesController.prototype, 'create')).toBe(true);
      expect(hasTermsGuard(EquipmentController.prototype, 'create')).toBe(true);
      expect(hasTermsGuard(OperatorsController.prototype, 'create')).toBe(true);
      expect(hasTermsGuard(PartsController.prototype, 'create')).toBe(true);
      expect(hasTermsGuard(ServicesController.prototype, 'create')).toBe(true);
      expect(hasTermsGuard(ChatController.prototype, 'createConversation')).toBe(true);
      expect(hasTermsGuard(ChatController.prototype, 'sendMessage')).toBe(true);
      expect(hasTermsGuard(ReviewsController.prototype, 'create')).toBe(true);

      // Must NOT be on reports, blocks, accept-terms, delete-account, or public reads
      expect(hasTermsGuard(ReportsController.prototype, 'create')).toBe(false);
      expect(hasTermsGuard(UserBlocksController.prototype, 'blockUser')).toBe(false);
      expect(hasTermsGuard(UsersController.prototype, 'acceptTerms')).toBe(false);
      expect(hasTermsGuard(UsersController.prototype, 'deleteAccount')).toBe(false);
      expect(hasTermsGuard(ListingsController.prototype, 'findAll')).toBe(false);
    });

    it('acceptTerms rejects version mismatch with 400 and stores accepted version when matching', async () => {
      const now = new Date();
      const prismaMock = {
        user: {
          update: jest.fn().mockResolvedValue({
            termsAcceptedAt: now,
            termsVersion: CURRENT_TERMS_VERSION,
          }),
        },
      };
      const usersService = new UsersService(
        prismaMock as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        mockStoredFiles(),
      );

      await expect(usersService.acceptTerms('u1', '1999-01-01')).rejects.toThrow(BadRequestException);
      expect(prismaMock.user.update).not.toHaveBeenCalled();

      const res = await usersService.acceptTerms('u1', CURRENT_TERMS_VERSION);
      expect(res).toEqual({
        termsAcceptedAt: now,
        termsVersion: CURRENT_TERMS_VERSION,
        currentTermsVersion: CURRENT_TERMS_VERSION,
      });
    });

    it('enforces REQUIRE_TERMS_ON_REGISTER flag on AuthService.signup while keeping old apps working when false', async () => {
      const origFlag = process.env.REQUIRE_TERMS_ON_REGISTER;
      try {
        const prismaMock = {
          user: {
            findFirst: jest.fn().mockResolvedValue(null),
            create: jest.fn().mockResolvedValue({ id: 'u-new', email: 'new@example.test' }),
          },
        };
        const filterService = new ContentFilterService({
          bannedTerm: { findMany: jest.fn().mockResolvedValue(TEST_TERMS) },
        } as never);
        const authService = new AuthService(
          prismaMock as never,
          { sendVerificationEmail: jest.fn().mockResolvedValue(undefined) } as never,
          { signVerificationToken: jest.fn().mockResolvedValue('vtok') } as never,
          {
            assertSignupIpLimit: jest.fn().mockResolvedValue(false),
            releaseSignupIpSlot: jest.fn().mockResolvedValue(undefined),
          } as never,
          { issue: jest.fn().mockResolvedValue('123456') } as never,
          {} as never,
          {} as never,
          {} as never,
          createTypedMock<GeoService>({ validateLocationPair: jest.fn() }),
          undefined,
          filterService,
        );

        // Default (false): old mobile client omitting acceptTerms succeeds
        delete process.env.REQUIRE_TERMS_ON_REGISTER;
        const okOld = await authService.signup({
          email: 'old@example.test',
          username: 'oldclient1',
          password: 'Password1',
          displayName: 'Old Client',
        });
        expect(okOld.requiresVerification).toBe(true);

        // Enabled (true): omitting acceptTerms throws 400 TERMS_REQUIRED
        process.env.REQUIRE_TERMS_ON_REGISTER = 'true';
        await expect(
          authService.signup({
            email: 'new@example.test',
            username: 'newclient1',
            password: 'Password1',
            displayName: 'New Client',
          }),
        ).rejects.toThrow(BadRequestException);

        // Enabled (true) with acceptTerms=true: succeeds and persists termsVersion
        await authService.signup({
          email: 'new2@example.test',
          username: 'newclient2',
          password: 'Password1',
          displayName: 'New Client 2',
          acceptTerms: true,
        });
        expect(prismaMock.user.create).toHaveBeenLastCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              termsVersion: CURRENT_TERMS_VERSION,
              termsAcceptedAt: expect.any(Date),
            }),
          }),
        );

        // Content filter blocks banned placeholder in displayName
        await expect(
          authService.signup({
            email: 'bad@example.test',
            username: 'cleanuser3',
            password: 'Password1',
            displayName: 'testbadword',
            acceptTerms: true,
          }),
        ).rejects.toThrow(BadRequestException);
      } finally {
        if (origFlag === undefined) {
          delete process.env.REQUIRE_TERMS_ON_REGISTER;
        } else {
          process.env.REQUIRE_TERMS_ON_REGISTER = origFlag;
        }
      }
    });
  });
});
