import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ListingStatus, MessageType } from '@prisma/client';
import { ChatService } from './chat.service';
import { SendMessageDto } from './dto/send-message.dto';
import { partialDto } from '../../test/helpers/dto-builders';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { UploadsService } from '../uploads/uploads.service';

const mockConversation = {
  id: 'conv-1',
  listingId: 'listing-1',
  participants: [
    { userId: 'buyer-1', user: { id: 'buyer-1', username: 'buyer', displayName: 'Buyer', avatarUrl: null } },
    { userId: 'seller-1', user: { id: 'seller-1', username: 'seller', displayName: 'Seller', avatarUrl: null } },
  ],
  listing: { id: 'listing-1', title: 'Test Car', slug: 'test-car' },
};

const mockMessage = {
  id: 'msg-1',
  content: 'مرحبا',
  type: 'TEXT',
  senderId: 'buyer-1',
  conversationId: 'conv-1',
  sender: { id: 'buyer-1', username: 'buyer', displayName: 'Buyer', avatarUrl: null },
};

const mockPrisma = {
  $queryRaw: jest.fn().mockResolvedValue([]),
  listing: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
  user: { findUnique: jest.fn() },
  conversation: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
  conversationParticipant: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 0 }),
  },
  message: {
    create: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
  },
  notification: { createMany: jest.fn() },
  $transaction: jest.fn(),
};

const mockNotifications = {
  create: jest.fn(),
};

const mockUploads = {
  deleteFile: jest.fn().mockResolvedValue(undefined),
};

describe('ChatService', () => {
  let service: ChatService;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
        { provide: NotificationsService, useValue: mockNotifications },
        { provide: UploadsService, useValue: mockUploads },
      ],
    }).compile();

    service = module.get<ChatService>(ChatService);
  });

  describe('createOrGetConversation', () => {
    it('should create a new conversation when entity is visible and owner active', async () => {
      mockPrisma.listing.findUnique.mockResolvedValue({
        id: 'listing-1',
        sellerId: 'seller-1',
        title: 'Car',
        status: 'ACTIVE',
        hiddenByOwnerStatus: false,
      });
      mockPrisma.user.findUnique.mockResolvedValue({ id: 'seller-1', status: 'ACTIVE' });
      mockPrisma.conversation.findFirst.mockResolvedValue(null);
      mockPrisma.conversation.create.mockResolvedValue(mockConversation);

      const result = await service.createOrGetConversation({ entityType: 'LISTING', entityId: 'listing-1' }, 'buyer-1');

      expect(result.id).toBe('conv-1');
      expect(mockPrisma.conversation.create).toHaveBeenCalledTimes(1);
    });

    it('should return existing conversation without re-checking active status', async () => {
      mockPrisma.listing.findUnique.mockResolvedValue({
        id: 'listing-1',
        sellerId: 'seller-1',
        title: 'Car',
        status: 'ACTIVE',
        hiddenByOwnerStatus: true,
      });
      mockPrisma.conversation.findFirst.mockResolvedValue(mockConversation);

      const result = await service.createOrGetConversation({ entityType: 'LISTING', entityId: 'listing-1' }, 'buyer-1');

      expect(result.id).toBe('conv-1');
      expect(mockPrisma.conversation.create).not.toHaveBeenCalled();
    });

    it.each(['SOLD', 'RENTED'])('should not open a new conversation on a %s listing', async (status) => {
      mockPrisma.listing.findUnique.mockResolvedValue({
        id: 'listing-1',
        sellerId: 'seller-1',
        title: 'Car',
        status,
        hiddenByOwnerStatus: false,
      });
      mockPrisma.conversation.findFirst.mockResolvedValue(null);

      await expect(
        service.createOrGetConversation({ entityType: 'LISTING', entityId: 'listing-1' }, 'buyer-1'),
      ).rejects.toMatchObject({ response: { code: 'LISTING_CLOSED' } });
      expect(mockPrisma.conversation.create).not.toHaveBeenCalled();
    });

    it('should keep an existing conversation open after the listing is sold', async () => {
      mockPrisma.listing.findUnique.mockResolvedValue({
        id: 'listing-1',
        sellerId: 'seller-1',
        title: 'Car',
        status: 'SOLD',
        hiddenByOwnerStatus: false,
      });
      mockPrisma.conversation.findFirst.mockResolvedValue(mockConversation);

      const result = await service.createOrGetConversation({ entityType: 'LISTING', entityId: 'listing-1' }, 'buyer-1');

      expect(result.id).toBe('conv-1');
      expect(mockPrisma.conversation.create).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException if new conversation target entity is hidden', async () => {
      mockPrisma.listing.findUnique.mockResolvedValue({
        id: 'listing-1',
        sellerId: 'seller-1',
        title: 'Car',
        status: 'ACTIVE',
        hiddenByOwnerStatus: true,
      });
      mockPrisma.conversation.findFirst.mockResolvedValue(null);

      await expect(
        service.createOrGetConversation({ entityType: 'LISTING', entityId: 'listing-1' }, 'buyer-1'),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if new conversation target owner is not ACTIVE', async () => {
      mockPrisma.listing.findUnique.mockResolvedValue({
        id: 'listing-1',
        sellerId: 'seller-1',
        title: 'Car',
        status: 'ACTIVE',
        hiddenByOwnerStatus: false,
      });
      mockPrisma.conversation.findFirst.mockResolvedValue(null);
      mockPrisma.user.findUnique.mockResolvedValue({ id: 'seller-1', status: 'BANNED' });

      await expect(
        service.createOrGetConversation({ entityType: 'LISTING', entityId: 'listing-1' }, 'buyer-1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw if listing not found', async () => {
      mockPrisma.listing.findUnique.mockResolvedValue(null);

      await expect(
        service.createOrGetConversation({ entityType: 'LISTING', entityId: 'nonexistent' }, 'buyer-1'),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw if seller tries to message themselves', async () => {
      mockPrisma.listing.findUnique.mockResolvedValue({
        id: 'listing-1',
        sellerId: 'seller-1',
        title: 'Car',
        status: 'ACTIVE',
        hiddenByOwnerStatus: false,
      });

      await expect(
        service.createOrGetConversation({ entityType: 'LISTING', entityId: 'listing-1' }, 'seller-1'),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('sendMessage', () => {
    it('should send a message and create notifications', async () => {
      mockPrisma.conversationParticipant.findFirst.mockResolvedValue({ id: 'p-1', userId: 'buyer-1' });
      mockPrisma.message.create.mockResolvedValue(mockMessage);
      mockPrisma.conversation.update.mockResolvedValue({});
      mockPrisma.conversationParticipant.findMany.mockResolvedValue([{ userId: 'seller-1' }]);
      mockNotifications.create.mockResolvedValue({});

      const result = await service.sendMessage('conv-1', { content: 'مرحبا' }, 'buyer-1');

      expect(result.content).toBe('مرحبا');
      expect(mockNotifications.create).toHaveBeenCalledTimes(1);
      expect(mockNotifications.create).toHaveBeenCalledWith(expect.objectContaining({
        type: 'MESSAGE',
        userId: 'seller-1',
      }));
    });

    it('should throw if user is not a participant', async () => {
      mockPrisma.conversationParticipant.findFirst.mockResolvedValue(null);

      await expect(
        service.sendMessage('conv-1', { content: 'test' }, 'outsider'),
      ).rejects.toThrow(ForbiddenException);
    });

    it.each([
      [MessageType.IMAGE, '/uploads/chat/photo.jpg', 'صورة'],
      [MessageType.FILE, '/uploads/chat/spec.pdf', 'ملف'],
      [MessageType.AUDIO, '/uploads/chat/voice.m4a', 'رسالة صوتية'],
    ])(
      'persists content="" and sets fallback notification body for %s without caption',
      async (type, mediaUrl, expectedBody) => {
        mockPrisma.conversationParticipant.findFirst.mockResolvedValue({
          id: 'p-1',
          userId: 'buyer-1',
        });
        mockPrisma.message.create.mockResolvedValue({
          ...mockMessage,
          content: '',
          type,
          mediaUrl,
        });
        mockPrisma.conversation.update.mockResolvedValue({});
        mockPrisma.conversationParticipant.findMany.mockResolvedValue([{ userId: 'seller-1' }]);
        mockNotifications.create.mockResolvedValue({});

        const result = await service.sendMessage(
          'conv-1',
          { type, mediaUrl },
          'buyer-1',
        );

        expect(result.content).toBe('');
        expect(mockPrisma.message.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              content: '',
              type,
              mediaUrl,
            }),
          }),
        );
        expect(mockNotifications.create).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'MESSAGE',
            body: expectedBody,
            userId: 'seller-1',
          }),
        );
      },
    );

    it('uses fallback notification body when IMAGE has whitespace-only caption', async () => {
      mockPrisma.conversationParticipant.findFirst.mockResolvedValue({
        id: 'p-1',
        userId: 'buyer-1',
      });
      mockPrisma.message.create.mockResolvedValue({
        ...mockMessage,
        content: '   ',
        type: MessageType.IMAGE,
        mediaUrl: '/uploads/chat/photo.jpg',
      });
      mockPrisma.conversation.update.mockResolvedValue({});
      mockPrisma.conversationParticipant.findMany.mockResolvedValue([{ userId: 'seller-1' }]);
      mockNotifications.create.mockResolvedValue({});

      await service.sendMessage(
        'conv-1',
        { type: MessageType.IMAGE, content: '   ', mediaUrl: '/uploads/chat/photo.jpg' },
        'buyer-1',
      );

      expect(mockNotifications.create).toHaveBeenCalledWith(
        expect.objectContaining({
          body: 'صورة',
        }),
      );
    });

    it('uses caption for notification body when media message has non-empty content', async () => {
      mockPrisma.conversationParticipant.findFirst.mockResolvedValue({
        id: 'p-1',
        userId: 'buyer-1',
      });
      mockPrisma.message.create.mockResolvedValue({
        ...mockMessage,
        content: 'فاتورة الفحص',
        type: MessageType.FILE,
        mediaUrl: '/uploads/chat/invoice.pdf',
      });
      mockPrisma.conversation.update.mockResolvedValue({});
      mockPrisma.conversationParticipant.findMany.mockResolvedValue([{ userId: 'seller-1' }]);
      mockNotifications.create.mockResolvedValue({});

      await service.sendMessage(
        'conv-1',
        {
          type: MessageType.FILE,
          content: 'فاتورة الفحص',
          mediaUrl: '/uploads/chat/invoice.pdf',
        },
        'buyer-1',
      );

      expect(mockNotifications.create).toHaveBeenCalledWith(
        expect.objectContaining({
          body: 'فاتورة الفحص',
        }),
      );
    });

    it.each([
      { content: '', type: MessageType.TEXT },
      { content: '   ', type: undefined },
    ])(
      'rejects empty/whitespace content via socket-style call without ValidationPipe: %j',
      async (dtoPayload) => {
        mockPrisma.conversationParticipant.findFirst.mockResolvedValue({
          id: 'p-1',
          userId: 'buyer-1',
        });

        await expect(
          service.sendMessage('conv-1', partialDto<SendMessageDto>(dtoPayload), 'buyer-1'),
        ).rejects.toThrow(new BadRequestException('محتوى الرسالة مطلوب'));
        expect(mockPrisma.message.create).not.toHaveBeenCalled();
      },
    );

    it('rejects SYSTEM messages via client/socket path (D-B23)', async () => {
      mockPrisma.conversationParticipant.findFirst.mockResolvedValue({
        id: 'p-1',
        userId: 'buyer-1',
      });

      await expect(
        service.sendMessage('conv-1', { content: 'تنبيه', type: MessageType.SYSTEM }, 'buyer-1'),
      ).rejects.toThrow(BadRequestException);
      expect(mockPrisma.message.create).not.toHaveBeenCalled();
    });

    it.each([
      { type: MessageType.IMAGE },
      { type: MessageType.FILE, mediaUrl: '' },
      { type: MessageType.AUDIO, mediaUrl: '   ' },
    ])(
      'rejects media message without mediaUrl via socket-style call: %j',
      async (dtoPayload) => {
        mockPrisma.conversationParticipant.findFirst.mockResolvedValue({
          id: 'p-1',
          userId: 'buyer-1',
        });

        await expect(
          service.sendMessage('conv-1', partialDto<SendMessageDto>(dtoPayload), 'buyer-1'),
        ).rejects.toThrow(BadRequestException);
        expect(mockPrisma.message.create).not.toHaveBeenCalled();
      },
    );
  });

  describe('markAsRead', () => {
    it('should mark conversation as read', async () => {
      mockPrisma.conversationParticipant.findFirst.mockResolvedValue({ id: 'p-1', userId: 'buyer-1' });
      mockPrisma.conversationParticipant.update.mockResolvedValue({});

      const result = await service.markAsRead('conv-1', 'buyer-1');
      expect(result.message).toContain('مقروءة');
    });
  });

  describe('deleteMessage (media cleanup & SSRF protection)', () => {
    const originalCloudName = process.env.CLOUDINARY_CLOUD_NAME;

    afterEach(() => {
      if (originalCloudName === undefined) {
        delete process.env.CLOUDINARY_CLOUD_NAME;
      } else {
        process.env.CLOUDINARY_CLOUD_NAME = originalCloudName;
      }
    });

    it('clears mediaUrl to null and deletes owned local file /uploads/chat/...', async () => {
      mockPrisma.message.findUnique.mockResolvedValue({
        id: 'msg-local-1',
        conversationId: 'conv-1',
        senderId: 'buyer-1',
        mediaUrl: '/uploads/chat/1732700-voice.m4a',
      });
      mockPrisma.message.update.mockResolvedValue({});
      mockPrisma.message.count.mockResolvedValue(0);

      const res = await service.deleteMessage('msg-local-1', 'buyer-1');

      expect(res).toEqual({ messageId: 'msg-local-1', conversationId: 'conv-1' });
      expect(mockPrisma.message.update).toHaveBeenCalledWith({
        where: { id: 'msg-local-1' },
        data: { isDeleted: true, deletedAt: expect.any(Date), content: '', mediaUrl: null },
      });
      expect(mockUploads.deleteFile).toHaveBeenCalledWith('chat/1732700-voice.m4a');
    });

    it('deletes owned Cloudinary raw PDF and video audio with resource_type key prefix', async () => {
      process.env.CLOUDINARY_CLOUD_NAME = 'souqone-cloud';
      mockPrisma.message.findUnique.mockResolvedValueOnce({
        id: 'msg-pdf-1',
        conversationId: 'conv-1',
        senderId: 'buyer-1',
        mediaUrl: 'https://res.cloudinary.com/souqone-cloud/raw/upload/v123/carone/chat/doc-1.pdf',
      });
      mockPrisma.message.update.mockResolvedValue({});
      mockPrisma.message.count.mockResolvedValue(0);

      await service.deleteMessage('msg-pdf-1', 'buyer-1');
      expect(mockUploads.deleteFile).toHaveBeenCalledTimes(1);
      expect(mockUploads.deleteFile).toHaveBeenCalledWith('raw:carone/chat/doc-1.pdf');

      mockUploads.deleteFile.mockClear();
      mockPrisma.message.findUnique.mockResolvedValueOnce({
        id: 'msg-audio-1',
        conversationId: 'conv-1',
        senderId: 'buyer-1',
        mediaUrl: 'https://res.cloudinary.com/souqone-cloud/video/upload/v123/carone/chat/rec-1.m4a',
      });

      await service.deleteMessage('msg-audio-1', 'buyer-1');
      expect(mockUploads.deleteFile).toHaveBeenCalledTimes(1);
      expect(mockUploads.deleteFile).toHaveBeenCalledWith('video:carone/chat/rec-1');
    });

    it('clears mediaUrl to null in DB but NEVER calls storage delete for listings, non-chat local, foreign, or wrong-cloud URLs (M-303 SSRF/tenant guard)', async () => {
      process.env.CLOUDINARY_CLOUD_NAME = 'souqone-cloud';
      mockPrisma.message.findUnique
        .mockResolvedValueOnce({
          id: 'msg-foreign-1',
          conversationId: 'conv-1',
          senderId: 'buyer-1',
          mediaUrl: 'https://evil.example.com/uploads/chat/steal.pdf',
        })
        .mockResolvedValueOnce({
          id: 'msg-other-cloud',
          conversationId: 'conv-1',
          senderId: 'buyer-1',
          mediaUrl: 'https://res.cloudinary.com/attacker-cloud/raw/upload/v1/carone/chat/doc.pdf',
        })
        .mockResolvedValueOnce({
          id: 'msg-listing-url',
          conversationId: 'conv-1',
          senderId: 'buyer-1',
          mediaUrl: 'https://res.cloudinary.com/souqone-cloud/image/upload/v1/carone/listings/other-car.jpg',
        })
        .mockResolvedValueOnce({
          id: 'msg-local-non-chat',
          conversationId: 'conv-1',
          senderId: 'buyer-1',
          mediaUrl: '/uploads/other-listing.jpg',
        });
      mockPrisma.message.update.mockResolvedValue({});
      mockPrisma.message.count.mockResolvedValue(0);

      await service.deleteMessage('msg-foreign-1', 'buyer-1');
      await service.deleteMessage('msg-other-cloud', 'buyer-1');
      await service.deleteMessage('msg-listing-url', 'buyer-1');
      await service.deleteMessage('msg-local-non-chat', 'buyer-1');

      expect(mockPrisma.message.update).toHaveBeenCalledTimes(4);
      expect(mockUploads.deleteFile).not.toHaveBeenCalled();
    });

    it('skips storage delete when another non-deleted message still references the same mediaUrl (M-303)', async () => {
      process.env.CLOUDINARY_CLOUD_NAME = 'souqone-cloud';
      const sharedUrl =
        'https://res.cloudinary.com/souqone-cloud/image/upload/v1/carone/chat/shared.jpg';
      mockPrisma.message.findUnique.mockResolvedValue({
        id: 'msg-copy-1',
        conversationId: 'conv-2',
        senderId: 'attacker-1',
        mediaUrl: sharedUrl,
      });
      mockPrisma.message.update.mockResolvedValue({});
      mockPrisma.message.count.mockResolvedValue(1);

      const res = await service.deleteMessage('msg-copy-1', 'attacker-1');

      expect(res).toEqual({ messageId: 'msg-copy-1', conversationId: 'conv-2' });
      expect(mockPrisma.message.count).toHaveBeenCalledWith({
        where: {
          id: { not: 'msg-copy-1' },
          isDeleted: false,
          mediaUrl: sharedUrl,
        },
      });
      expect(mockUploads.deleteFile).not.toHaveBeenCalled();
    });

    it('succeeds cleanly even when storage deleteFile rejects (best-effort cleanup)', async () => {
      mockPrisma.message.findUnique.mockResolvedValue({
        id: 'msg-err-1',
        conversationId: 'conv-1',
        senderId: 'buyer-1',
        mediaUrl: '/uploads/chat/voice.m4a',
      });
      mockPrisma.message.update.mockResolvedValue({});
      mockPrisma.message.count.mockResolvedValue(0);
      mockUploads.deleteFile.mockRejectedValueOnce(new Error('Storage unreachable'));

      const res = await service.deleteMessage('msg-err-1', 'buyer-1');
      expect(res).toEqual({ messageId: 'msg-err-1', conversationId: 'conv-1' });
      expect(mockUploads.deleteFile).toHaveBeenCalledTimes(1);
    });
  });

  describe('D-519 conversation listing.status', () => {
    function projectListingBySelect(
      raw: Record<string, unknown>,
      select?: Record<string, unknown>,
    ): Record<string, unknown> {
      if (!select) return raw;
      const projected: Record<string, unknown> = {};
      for (const key of Object.keys(select)) {
        if (select[key]) {
          projected[key] = raw[key];
        }
      }
      return projected;
    }

    const fullListingRow = {
      id: 'listing-sold-1',
      title: 'تويوتا لاندكروزر 2023',
      slug: 'toyota-land-cruiser-2023',
      sellerId: 'seller-1',
      status: ListingStatus.SOLD,
      images: [{ url: 'https://cdn.example.com/car.jpg' }],
    };

    it('includes listing.status in getConversations when Prisma projects by select', async () => {
      mockPrisma.conversation.findMany.mockImplementation(async (args?: { include?: { listing?: { select?: Record<string, unknown> } } }) => [
        {
          id: 'conv-list-1',
          entityType: 'LISTING',
          entityId: fullListingRow.id,
          listingId: fullListingRow.id,
          listing: projectListingBySelect(fullListingRow, args?.include?.listing?.select),
          participants: [
            { userId: 'buyer-1', user: { id: 'buyer-1', username: 'buyer', displayName: 'Buyer', avatarUrl: null } },
            { userId: 'seller-1', user: { id: 'seller-1', username: 'seller', displayName: 'Seller', avatarUrl: null } },
          ],
          messages: [],
        },
      ]);

      const rooms = await service.getConversations('buyer-1');

      expect(rooms).toHaveLength(1);
      expect(rooms[0].listing?.status).toBe(ListingStatus.SOLD);
    });

    it('includes listing.status in createOrGetConversation (existing and new) when Prisma projects by select', async () => {
      mockPrisma.listing.findUnique.mockResolvedValue({
        id: fullListingRow.id,
        sellerId: fullListingRow.sellerId,
        title: fullListingRow.title,
        status: ListingStatus.ACTIVE,
        hiddenByOwnerStatus: false,
        images: fullListingRow.images,
      });
      mockPrisma.user.findUnique.mockResolvedValue({ id: 'seller-1', status: 'ACTIVE' });

      // Existing conversation path
      mockPrisma.conversation.findFirst.mockImplementationOnce(
        async (args?: { include?: { listing?: { select?: Record<string, unknown> } } }) => ({
          id: 'conv-existing-1',
          entityType: 'LISTING',
          entityId: fullListingRow.id,
          listingId: fullListingRow.id,
          listing: projectListingBySelect(fullListingRow, args?.include?.listing?.select),
          participants: [
            { userId: 'buyer-1', isArchived: false, user: { id: 'buyer-1', username: 'buyer', displayName: 'Buyer', avatarUrl: null } },
            { userId: 'seller-1', isArchived: false, user: { id: 'seller-1', username: 'seller', displayName: 'Seller', avatarUrl: null } },
          ],
          messages: [],
        }),
      );

      const existingRoom = await service.createOrGetConversation(
        { entityType: 'LISTING', entityId: fullListingRow.id },
        'buyer-1',
      );
      expect(existingRoom.listing?.status).toBe(ListingStatus.SOLD);

      // New conversation path
      mockPrisma.conversation.findFirst.mockResolvedValueOnce(null);
      mockPrisma.conversation.create.mockImplementationOnce(
        async (args?: { include?: { listing?: { select?: Record<string, unknown> } } }) => ({
          id: 'conv-created-1',
          entityType: 'LISTING',
          entityId: fullListingRow.id,
          listingId: fullListingRow.id,
          listing: projectListingBySelect(fullListingRow, args?.include?.listing?.select),
          participants: [
            { userId: 'buyer-1', user: { id: 'buyer-1', username: 'buyer', displayName: 'Buyer', avatarUrl: null } },
            { userId: 'seller-1', user: { id: 'seller-1', username: 'seller', displayName: 'Seller', avatarUrl: null } },
          ],
        }),
      );

      const createdRoom = await service.createOrGetConversation(
        { entityType: 'LISTING', entityId: fullListingRow.id },
        'buyer-1',
      );
      expect(createdRoom.listing?.status).toBe(ListingStatus.SOLD);
    });
  });
});
