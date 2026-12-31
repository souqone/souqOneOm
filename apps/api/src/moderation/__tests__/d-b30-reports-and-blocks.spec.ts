import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { NotificationType, ReportReason, ReportStatus, ReportTargetType } from '@prisma/client';
import { Socket } from 'socket.io';
import { ReportsService, MAX_REPORTS_PER_24H } from '../reports.service';
import { UserBlocksService, MAX_BLOCKS_PER_USER } from '../user-blocks.service';
import { CreateReportDto } from '../dto/create-report.dto';
import { ChatService } from '../../chat/chat.service';
import { ChatGateway } from '../../chat/chat.gateway';
import { CreateConversationDto } from '../../chat/dto/create-conversation.dto';
import { SendMessageDto } from '../../chat/dto/send-message.dto';
import { ReviewsService } from '../../reviews/reviews.service';
import { CreateReviewDto } from '../../reviews/dto/create-review.dto';
import { ContactService } from '../../contact/contact.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { ListingsService } from '../../listings/listings.service';
import { QueryListingsDto } from '../../listings/dto/query-listings.dto';
import { AccountDeletionJob } from '../../users/account-deletion.job';
import { partialDto, partialEntity } from '../../../test/helpers/dto-builders';
import { mockStoredFiles } from '../../../test/helpers/stored-files';

describe('D-B30 — Reports, User Blocks & Enforcement', () => {
  describe('CreateReportDto whitelist validation', () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    it('rejects unknown fields with 400 BadRequestException', async () => {
      await expect(
        pipe.transform(
          {
            targetType: ReportTargetType.USER,
            targetId: 'u-target',
            reason: ReportReason.SCAM,
            unknownInjectedField: 'bad',
          },
          { type: 'body', metatype: CreateReportDto },
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('requires valid targetModel when targetType is LISTING', async () => {
      await expect(
        pipe.transform(
          {
            targetType: ReportTargetType.LISTING,
            targetId: 'l-1',
            reason: ReportReason.SCAM,
          },
          { type: 'body', metatype: CreateReportDto },
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('ReportsService', () => {
    let service: ReportsService;
    let prisma: any;
    let redis: any;
    let expoPush: any;
    let mailService: any;

    beforeEach(() => {
      prisma = {
        listing: { findUnique: jest.fn() },
        user: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([{ id: 'admin-1' }]) },
        message: { findUnique: jest.fn() },
        review: { findUnique: jest.fn() },
        report: {
          findUnique: jest.fn().mockResolvedValue(null),
          count: jest.fn().mockResolvedValue(0),
          create: jest.fn().mockResolvedValue({ id: 'rep-1', status: ReportStatus.OPEN }),
        },
        notification: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
      };
      redis = {
        isReady: jest.fn().mockReturnValue(true),
        setNX: jest.fn().mockResolvedValue(true),
      };
      expoPush = { sendToUser: jest.fn().mockResolvedValue(undefined) };
      mailService = { sendModerationDigestEmail: jest.fn().mockResolvedValue(undefined) };

      service = new ReportsService(prisma, redis, expoPush, mailService);
    });

    it('creates a report for a visible listing and notifies admins (in-app + batched push)', async () => {
      prisma.listing.findUnique.mockResolvedValue({
        id: 'l-1',
        sellerId: 'u-seller',
        status: 'ACTIVE',
        hiddenByOwnerStatus: false,
        hiddenByModeration: false,
      });

      const res = await service.createReport(
        {
          targetType: ReportTargetType.LISTING,
          targetId: 'l-1',
          targetModel: 'listing',
          reason: ReportReason.SCAM,
          details: 'Suspicious listing',
        },
        'u-reporter',
      );

      expect(res).toEqual({ id: 'rep-1', status: ReportStatus.OPEN, alreadyReported: false });
      expect(prisma.report.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            reporterId: 'u-reporter',
            targetOwnerId: 'u-seller',
            targetModel: 'listing',
          }),
        }),
      );
      expect(prisma.notification.createMany).toHaveBeenCalledTimes(1);
      expect(expoPush.sendToUser).toHaveBeenCalledTimes(1);
    });

    it('batches admin Expo pushes to at most 1 per 5 minutes while still creating in-app notifications', async () => {
      prisma.listing.findUnique.mockResolvedValue({
        id: 'l-1',
        sellerId: 'u-seller',
        status: 'ACTIVE',
        hiddenByOwnerStatus: false,
        hiddenByModeration: false,
      });
      redis.setNX.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

      await service.createReport(
        { targetType: ReportTargetType.LISTING, targetId: 'l-1', targetModel: 'listing', reason: ReportReason.SCAM },
        'u-rep-1',
      );
      await service.createReport(
        { targetType: ReportTargetType.LISTING, targetId: 'l-1', targetModel: 'listing', reason: ReportReason.OFFENSIVE },
        'u-rep-2',
      );

      expect(prisma.notification.createMany).toHaveBeenCalledTimes(2);
      expect(expoPush.sendToUser).toHaveBeenCalledTimes(1);
    });

    it('returns { alreadyReported: true } on duplicate and on P2002 race', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'u-target', status: 'ACTIVE', deletedAt: null });
      prisma.report.findUnique.mockResolvedValueOnce({ id: 'rep-existing' });

      const dup = await service.createReport(
        { targetType: ReportTargetType.USER, targetId: 'u-target', reason: ReportReason.HARASSMENT },
        'u-reporter',
      );
      expect(dup).toEqual({ alreadyReported: true });

      prisma.report.findUnique.mockResolvedValueOnce(null);
      prisma.report.create.mockRejectedValueOnce({ code: 'P2002' });
      const race = await service.createReport(
        { targetType: ReportTargetType.USER, targetId: 'u-target', reason: ReportReason.HARASSMENT },
        'u-reporter',
      );
      expect(race).toEqual({ alreadyReported: true });
    });

    it('rejects self-report with 400 code SELF_REPORT', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'u-me', status: 'ACTIVE', deletedAt: null });
      try {
        await service.createReport(
          { targetType: ReportTargetType.USER, targetId: 'u-me', reason: ReportReason.OTHER },
          'u-me',
        );
        fail('Expected BadRequestException');
      } catch (err: any) {
        expect(err).toBeInstanceOf(BadRequestException);
        expect(err.getResponse()).toEqual(expect.objectContaining({ code: 'SELF_REPORT' }));
      }
    });

    it('rejects the 21st report in 24h with 429 code REPORT_LIMIT', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'u-target', status: 'ACTIVE', deletedAt: null });
      prisma.report.count.mockResolvedValue(MAX_REPORTS_PER_24H);

      try {
        await service.createReport(
          { targetType: ReportTargetType.USER, targetId: 'u-target', reason: ReportReason.SCAM },
          'u-reporter',
        );
        fail('Expected 429');
      } catch (err: any) {
        expect(err).toBeInstanceOf(HttpException);
        expect(err.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
        expect(err.getResponse()).toEqual(expect.objectContaining({ code: 'REPORT_LIMIT' }));
      }
    });

    it('returns 404 for moderation-hidden listing target', async () => {
      prisma.listing.findUnique.mockResolvedValue({
        id: 'l-hidden',
        sellerId: 'u-seller',
        status: 'ACTIVE',
        hiddenByOwnerStatus: false,
        hiddenByModeration: true,
      });

      await expect(
        service.createReport(
          { targetType: ReportTargetType.LISTING, targetId: 'l-hidden', targetModel: 'listing', reason: ReportReason.SCAM },
          'u-reporter',
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('UserBlocksService', () => {
    let service: UserBlocksService;
    let prisma: any;

    beforeEach(() => {
      prisma = {
        user: { findUnique: jest.fn() },
        userBlock: {
          findUnique: jest.fn().mockResolvedValue(null),
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([]),
          count: jest.fn().mockResolvedValue(0),
          create: jest.fn().mockResolvedValue({ blockerId: 'u1', blockedId: 'u2' }),
          deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
      };
      service = new UserBlocksService(prisma);
    });

    it('rejects self-block with 400, unknown user with 404, and >500 with BLOCK_LIMIT', async () => {
      await expect(service.blockUser('u1', 'u1')).rejects.toThrow(BadRequestException);

      prisma.user.findUnique.mockResolvedValueOnce(null);
      await expect(service.blockUser('u1', 'u-missing')).rejects.toThrow(NotFoundException);

      prisma.user.findUnique.mockResolvedValueOnce({ id: 'u2', status: 'ACTIVE', deletedAt: null });
      prisma.userBlock.count.mockResolvedValueOnce(MAX_BLOCKS_PER_USER);
      try {
        await service.blockUser('u1', 'u2');
        fail('Expected BLOCK_LIMIT');
      } catch (err: any) {
        expect(err).toBeInstanceOf(BadRequestException);
        expect(err.getResponse()).toEqual(expect.objectContaining({ code: 'BLOCK_LIMIT' }));
      }
    });

    it('is idempotent on block and unblock', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'u2', status: 'ACTIVE', deletedAt: null });
      prisma.userBlock.findUnique.mockResolvedValueOnce({ blockerId: 'u1' });
      expect(await service.blockUser('u1', 'u2')).toEqual({ blocked: true, alreadyBlocked: true });
      expect(await service.unblockUser('u1', 'u2')).toEqual({ unblocked: true });
    });
  });

  describe('Enforcement across Chat, Socket, Reviews, Contact, Notifications, Listings & Account Deletion', () => {
    it('blocks createOrGetConversation and sendMessage (REST + WebSocket) in both directions with 403 USER_BLOCKED', async () => {
      const prisma: any = {
        listing: {
          findUnique: jest.fn().mockResolvedValue({
            sellerId: 'u-seller',
            title: 'Car',
            status: 'ACTIVE',
            hiddenByOwnerStatus: false,
            hiddenByModeration: false,
            images: [],
          }),
        },
        conversationParticipant: {
          findFirst: jest.fn().mockResolvedValue({ id: 'cp-1', userId: 'u-buyer', isArchived: false }),
          findMany: jest.fn().mockResolvedValue([{ userId: 'u-seller', isArchived: false }]),
        },
        message: { create: jest.fn() },
      };
      const events: any = { emit: jest.fn() };
      const notifications: any = { create: jest.fn() };
      const userBlocks: any = {
        isBlockedEitherWay: jest.fn().mockResolvedValue(true),
      };

      const chatService = new ChatService(prisma, events, notifications, mockStoredFiles(), userBlocks);

      await expect(
        chatService.createOrGetConversation(partialDto<CreateConversationDto>({ entityType: 'LISTING', entityId: 'l-1' }), 'u-buyer'),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        chatService.sendMessage('conv-1', partialDto<SendMessageDto>({ content: 'Hi' }), 'u-buyer'),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.message.create).not.toHaveBeenCalled();
      expect(notifications.create).not.toHaveBeenCalled();

      // WebSocket send-message goes through ChatService.sendMessage and returns success: false
      const gateway = new ChatGateway(
        chatService,
        { isReady: () => false } as never,
        prisma,
      );
      const wsRes = await gateway.handleSendMessage(
        partialEntity<Socket>({ data: { user: { sub: 'u-buyer' } }, emit: jest.fn() }),
        { conversationId: 'conv-1', content: 'Hi' },
      );
      expect(wsRes).toEqual(expect.objectContaining({ success: false }));
      expect(prisma.message.create).not.toHaveBeenCalled();
    });

    it('blocks reviews in both directions with 403 USER_BLOCKED', async () => {
      const prisma: any = {
        user: { findUnique: jest.fn().mockResolvedValue({ id: 'u-seller' }) },
      };
      const userBlocks: any = { isBlockedEitherWay: jest.fn().mockResolvedValue(true) };
      const reviewsService = new ReviewsService(prisma, { create: jest.fn() } as never, userBlocks);

      await expect(
        reviewsService.create(partialDto<CreateReviewDto>({ rating: 5, entityType: 'USER', entityId: 'u-seller' }), 'u-buyer'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('blocks ContactService.getContact in both directions with 403 USER_BLOCKED', async () => {
      const prisma: any = {
        listing: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'l-1',
            sellerId: 'u-seller',
            status: 'ACTIVE',
            whatsappEnabled: true,
            hiddenByOwnerStatus: false,
            hiddenByModeration: false,
          }),
        },
      };
      const redis: any = { exists: jest.fn(), set: jest.fn(), incr: jest.fn() };
      const userBlocks: any = { isBlockedEitherWay: jest.fn().mockResolvedValue(true) };
      const contactService = new ContactService(prisma, redis, userBlocks);

      await expect(contactService.getContact('LISTING', 'l-1', 'u-buyer')).rejects.toThrow(
        ForbiddenException,
      );
      expect(redis.set).not.toHaveBeenCalled();
    });

    it('suppresses NotificationsService.create when actor and recipient are blocked either way', async () => {
      const prisma: any = { notification: { create: jest.fn() } };
      const userBlocks: any = { isBlockedEitherWay: jest.fn().mockResolvedValue(true) };
      const notifService = new NotificationsService(
        prisma,
        { emit: jest.fn() } as never,
        { sendToUser: jest.fn() } as never,
        { sendToUser: jest.fn() } as never,
        userBlocks,
      );

      const res = await notifService.create({
        type: NotificationType.MESSAGE,
        title: 'New msg',
        body: 'Hello',
        userId: 'u-recipient',
        actorId: 'u-sender',
      });
      expect(res).toBeNull();
      expect(prisma.notification.create).not.toHaveBeenCalled();
    });

    it('excludes blocked sellers from ListingsService.findAll for the blocker ONLY (blocked user still sees blocker listings)', async () => {
      const repo: any = { findMany: jest.fn().mockResolvedValue([[], 0]) };
      const redis: any = { get: jest.fn().mockResolvedValue(null), set: jest.fn() };
      const userBlocks: any = {
        getBlockedIdsByBlocker: jest.fn(async (viewerId: string) =>
          viewerId === 'u-blocker' ? ['u-blocked'] : [],
        ),
      };
      const listingsService = new ListingsService(
        {} as never,
        redis,
        {} as never,
        repo,
        { emit: jest.fn() } as never,
        {} as never,
        {} as never,
        mockStoredFiles(),
        userBlocks,
      );

      // Blocker sees sellerId notIn ['u-blocked']
      await listingsService.findAll(partialDto<QueryListingsDto>({ page: 1, limit: 20 }), 'u-blocker');
      expect(repo.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          AND: expect.arrayContaining([{ sellerId: { notIn: ['u-blocked'] } }]),
        }),
        expect.anything(),
        0,
        20,
      );

      // Blocked user does NOT get blocker excluded
      await listingsService.findAll(partialDto<QueryListingsDto>({ page: 1, limit: 20 }), 'u-blocked');
      const secondWhere = repo.findMany.mock.calls[1][0];
      expect(secondWhere.AND).toBeUndefined();
    });

    it('AccountDeletionJob nullifies reporterId on reports and deletes userBlock rows in both directions', async () => {
      const tx: any = {
        user: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'u-del',
            deletionScheduledAt: new Date(Date.now() - 1000),
            status: 'ACTIVE',
            email: 'del@example.test',
            displayName: 'Del',
            role: 'USER',
          }),
          update: jest.fn().mockResolvedValue({}),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        authIdentity: { deleteMany: jest.fn().mockResolvedValue({}) },
        refreshToken: { deleteMany: jest.fn().mockResolvedValue({}) },
        otpChallenge: { deleteMany: jest.fn().mockResolvedValue({}) },
        pushToken: { deleteMany: jest.fn().mockResolvedValue({}) },
        pushSubscription: { deleteMany: jest.fn().mockResolvedValue({}) },
        favorite: { deleteMany: jest.fn().mockResolvedValue({}) },
        notification: { deleteMany: jest.fn().mockResolvedValue({}) },
        report: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
        userBlock: { deleteMany: jest.fn().mockResolvedValue({ count: 3 }) },
        listing: { updateMany: jest.fn().mockResolvedValue({}) },
        busListing: { updateMany: jest.fn().mockResolvedValue({}) },
        equipmentListing: { updateMany: jest.fn().mockResolvedValue({}) },
        operatorListing: { updateMany: jest.fn().mockResolvedValue({}) },
        sparePart: { updateMany: jest.fn().mockResolvedValue({}) },
        carService: { updateMany: jest.fn().mockResolvedValue({}) },
        driverJob: { updateMany: jest.fn().mockResolvedValue({}) },
        driverProfile: { updateMany: jest.fn().mockResolvedValue({}) },
        employerProfile: { updateMany: jest.fn().mockResolvedValue({}) },
        carrierProfile: { updateMany: jest.fn().mockResolvedValue({}) },
        transportRequest: { updateMany: jest.fn().mockResolvedValue({}) },
        transportQuote: { updateMany: jest.fn().mockResolvedValue({}) },
        subscription: { updateMany: jest.fn().mockResolvedValue({}) },
        payment: { updateMany: jest.fn().mockResolvedValue({}) },
        driverVerification: { deleteMany: jest.fn().mockResolvedValue({}) },
        adminAuditLog: { create: jest.fn().mockResolvedValue({}) },
        feedDeviceLink: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
        userInterest: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
        userSearchEvent: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
        feedPersonalizationSetting: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
        feedSellerStat: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
        feedItem: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
      };
      const prisma: any = {
        user: {
          findMany: jest.fn().mockResolvedValueOnce([
            {
              id: 'u-del',
              deletionScheduledAt: new Date(Date.now() - 1000),
              status: 'ACTIVE',
              email: 'del@example.test',
              displayName: 'Del',
              role: 'USER',
            },
          ]).mockResolvedValue([]),
        },
        listingImage: { findMany: jest.fn().mockResolvedValue([]) },
        busListingImage: { findMany: jest.fn().mockResolvedValue([]) },
        equipmentListingImage: { findMany: jest.fn().mockResolvedValue([]) },
        sparePartImage: { findMany: jest.fn().mockResolvedValue([]) },
        carServiceImage: { findMany: jest.fn().mockResolvedValue([]) },
        payment: { count: jest.fn().mockResolvedValue(0) },
        subscription: { count: jest.fn().mockResolvedValue(0) },
        transportBooking: { count: jest.fn().mockResolvedValue(0) },
        transportQuote: { count: jest.fn().mockResolvedValue(0) },
        operatorListing: { findMany: jest.fn().mockResolvedValue([]) },
        driverProfile: { findMany: jest.fn().mockResolvedValue([]) },
        employerProfile: { findMany: jest.fn().mockResolvedValue([]) },
        carrierProfile: { findMany: jest.fn().mockResolvedValue([]) },
        driverVerification: { findMany: jest.fn().mockResolvedValue([]) },
        $transaction: jest.fn((cb: any) => cb(tx)),
      };
      const job = new AccountDeletionJob(
        prisma,
        { isReady: () => false } as never,
        { hideAllForUser: jest.fn().mockResolvedValue(undefined) } as never,
        { deleteByPublicId: jest.fn().mockResolvedValue(undefined) } as never,
        { sendFinalDeletionEmail: jest.fn().mockResolvedValue(undefined) } as never,
        { revokeUserTokens: jest.fn().mockResolvedValue(undefined), bumpTokenVersion: jest.fn().mockResolvedValue(undefined) } as never,
      );

      await job.runAccountDeletion();

      expect(tx.report.updateMany).toHaveBeenCalledWith({
        where: { reporterId: 'u-del' },
        data: { reporterId: null },
      });
      expect(tx.userBlock.deleteMany).toHaveBeenCalledWith({
        where: { OR: [{ blockerId: 'u-del' }, { blockedId: 'u-del' }] },
      });
    });
  });
});
