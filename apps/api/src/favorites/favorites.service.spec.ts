import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { FavoritesService } from './favorites.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OperatorLiveService } from '../operators/operator-live.service';
import { operatorLiveOf } from '../../test/helpers/operator-live';

const mockPrisma = {
  listing: { findUnique: jest.fn() },
  driverJob: { findUnique: jest.fn() },
  sparePart: { findUnique: jest.fn() },
  carService: { findUnique: jest.fn() },
  operatorListing: { findMany: jest.fn() },
  busListing: { findMany: jest.fn() },
  favorite: {
    findUnique: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    delete: jest.fn(),
    count: jest.fn(),
  },
  notification: { create: jest.fn() },
  $transaction: jest.fn(),
};

const operatorLive = operatorLiveOf({ 'owner-1': { isOnline: true, averageRating: 4.8, reviewCount: 12 } });

const mockNotifications = {
  create: jest.fn().mockResolvedValue({}),
};

describe('FavoritesService', () => {
  let service: FavoritesService;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FavoritesService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: NotificationsService, useValue: mockNotifications },
        { provide: OperatorLiveService, useValue: operatorLive },
      ],
    }).compile();

    service = module.get<FavoritesService>(FavoritesService);
  });

  it('gives favourite operators their presence and rating', async () => {
    const visible = { status: 'ACTIVE', hiddenByOwnerStatus: false, hiddenByModeration: false };
    const favorite = (entityId: string) => ({ id: `fav-${entityId}`, entityType: 'OPERATOR_LISTING', entityId, createdAt: new Date(0), listing: null });
    mockPrisma.$transaction.mockResolvedValue([[favorite('op-1'), favorite('op-2')], 2]);
    mockPrisma.operatorListing.findMany.mockResolvedValue([
      { id: 'op-1', userId: 'owner-1', ...visible },
      { id: 'op-2', userId: 'owner-2', ...visible },
    ]);

    const { items } = await service.getUserFavorites('user-1');

    expect(items).toMatchObject([
      { operatorListing: { id: 'op-1', isOnline: true, averageRating: 4.8, reviewCount: 12 } },
      { operatorListing: { id: 'op-2', isOnline: false, averageRating: null, reviewCount: 0 } },
    ]);
  });

  it('gives no plate number with a favourite bus', async () => {
    const favorite = { id: 'fav-bus', entityType: 'BUS_LISTING', entityId: 'bus-1', createdAt: new Date(0), listing: null };
    mockPrisma.$transaction.mockResolvedValue([[favorite], 1]);
    mockPrisma.busListing.findMany.mockResolvedValue([
      { id: 'bus-1', userId: 'owner-1', title: 'Bus', plateNumber: '123 AB', status: 'ACTIVE', hiddenByOwnerStatus: false, hiddenByModeration: false, deletedAt: null },
    ]);

    const { items } = await service.getUserFavorites('user-1');

    expect(items).toHaveLength(1);
    expect(items[0]).toHaveProperty('busListing.id', 'bus-1');
    expect(items[0]).toHaveProperty('busListing.plateNumber', null);
  });

  describe('toggle', () => {
    it('should add to favorites if not already favorited', async () => {
      mockPrisma.listing.findUnique.mockResolvedValue({ id: 'listing-1', title: 'Car' });
      mockPrisma.favorite.findUnique.mockResolvedValue(null);
      mockPrisma.favorite.create.mockResolvedValue({});

      const result = await service.toggle('LISTING', 'listing-1', 'user-1');
      expect(result.favorited).toBe(true);
      expect(mockPrisma.favorite.create).toHaveBeenCalledTimes(1);
    });

    it('should remove from favorites if already favorited', async () => {
      mockPrisma.listing.findUnique.mockResolvedValue({ id: 'listing-1', title: 'Car' });
      mockPrisma.favorite.findUnique.mockResolvedValue({ id: 'fav-1' });
      mockPrisma.favorite.delete.mockResolvedValue({});

      const result = await service.toggle('LISTING', 'listing-1', 'user-1');
      expect(result.favorited).toBe(false);
      expect(mockPrisma.favorite.delete).toHaveBeenCalledTimes(1);
    });

    it('should throw if entity not found', async () => {
      mockPrisma.listing.findUnique.mockResolvedValue(null);

      await expect(service.toggle('LISTING', 'nonexistent', 'user-1')).rejects.toThrow(NotFoundException);
    });
  });

  describe('checkFavorite', () => {
    it('should return true if favorited', async () => {
      mockPrisma.favorite.findUnique.mockResolvedValue({ id: 'fav-1' });

      const result = await service.checkFavorite('LISTING', 'listing-1', 'user-1');
      expect(result.favorited).toBe(true);
    });

    it('should return false if not favorited', async () => {
      mockPrisma.favorite.findUnique.mockResolvedValue(null);

      const result = await service.checkFavorite('LISTING', 'listing-1', 'user-1');
      expect(result.favorited).toBe(false);
    });
  });

  describe('getUserFavorites', () => {
    it('should return paginated favorites with visible items', async () => {
      const mockItems = [{
        id: 'fav-1',
        entityType: 'LISTING',
        entityId: 'listing-1',
        createdAt: new Date(),
        listing: {
          id: 'listing-1',
          title: 'Car',
          status: 'ACTIVE',
          hiddenByOwnerStatus: false,
          images: [{ url: 'img.jpg' }],
          seller: { id: 's1', username: 'test', displayName: 'Test', avatarUrl: null },
        },
      }];
      mockPrisma.$transaction.mockResolvedValue([mockItems, 1]);

      const result = await service.getUserFavorites('user-1', undefined, 1, 10);
      expect(result.items).toHaveLength(1);
      expect(result.meta.total).toBe(1);
    });

    it('should filter out items with hiddenByOwnerStatus: true or draft status', async () => {
      const mockItems = [
        {
          id: 'fav-1',
          entityType: 'LISTING',
          entityId: 'listing-1',
          createdAt: new Date(),
          listing: {
            id: 'listing-1',
            title: 'Car 1',
            status: 'ACTIVE',
            hiddenByOwnerStatus: true,
            images: [],
            seller: { id: 's1', username: 'test', displayName: 'Test', avatarUrl: null },
          },
        },
        {
          id: 'fav-2',
          entityType: 'LISTING',
          entityId: 'listing-2',
          createdAt: new Date(),
          listing: {
            id: 'listing-2',
            title: 'Car 2',
            status: 'DRAFT',
            hiddenByOwnerStatus: false,
            images: [],
            seller: { id: 's1', username: 'test', displayName: 'Test', avatarUrl: null },
          },
        },
      ];
      mockPrisma.$transaction.mockResolvedValue([mockItems, 2]);

      const result = await service.getUserFavorites('user-1', undefined, 1, 10);
      expect(result.items).toHaveLength(0);
    });
  });
});
