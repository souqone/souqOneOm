import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { IMAGE_COUNT_INCLUDE, USER_SELECT } from '../common/utils/entity.utils';
import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { isEntityPubliclyVisible } from '../common/public-visibility';
import { VisibilityPrismaDelegateName } from '../common/constants/owner-visibility.registry';
import {
  HOME_FEED_ENGAGEMENT_EVENT,
  HomeFeedEngagementPayload,
} from '../common/events/home-feed-engagement.event';

const IMAGES_INCLUDE = { images: { orderBy: { order: 'asc' as const }, take: 5 }, ...IMAGE_COUNT_INCLUDE } as const;
const USER_INCLUDE = { user: { select: USER_SELECT } } as const;
const SELLER_INCLUDE = { seller: { select: USER_SELECT } } as const;
/** Same location refs the browse endpoints send, so favorites cards can show the location. */
const LOCATION_INCLUDE = { governorateRef: true, wilayaRef: true } as const;

const ENTITY_TYPE_TO_MODEL: Record<string, VisibilityPrismaDelegateName> = {
  [ENTITY_TYPES.LISTING]: 'listing',
  [ENTITY_TYPES.BUS_LISTING]: 'busListing',
  [ENTITY_TYPES.EQUIPMENT_LISTING]: 'equipmentListing',
  [ENTITY_TYPES.OPERATOR_LISTING]: 'operatorListing',
  [ENTITY_TYPES.SPARE_PART]: 'sparePart',
  [ENTITY_TYPES.CAR_SERVICE]: 'carService',
  [ENTITY_TYPES.JOB]: 'driverJob',
  [ENTITY_TYPES.DRIVER_JOB]: 'driverJob',
  [ENTITY_TYPES.TRANSPORT_REQUEST]: 'transportRequest',
  [ENTITY_TYPES.DRIVER_PROFILE]: 'driverProfile',
  [ENTITY_TYPES.EMPLOYER_PROFILE]: 'employerProfile',
  [ENTITY_TYPES.CARRIER_PROFILE]: 'carrierProfile',
};

@Injectable()
export class FavoritesService {
  private readonly logger = new Logger(FavoritesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  async toggle(
    entityType: string,
    entityId: string,
    userId: string,
  ) {
    // Validate entity exists
    const entityTitle = await this.resolveEntityTitle(entityType, entityId);
    if (!entityTitle) {
      throw new NotFoundException('العنصر غير موجود');
    }

    const existing = await this.prisma.favorite.findUnique({
      where: {
        userId_entityType_entityId: { userId, entityType, entityId },
      },
    });

    if (existing) {
      await this.prisma.favorite.delete({ where: { id: existing.id } });
      return { favorited: false };
    }

    await this.prisma.favorite.create({
      data: {
        userId,
        entityType,
        entityId,
        // Keep listingId populated for LISTING type (backward compat)
        ...(entityType === ENTITY_TYPES.LISTING ? { listingId: entityId } : {}),
      },
    });

    // Home plan R4: the home feed counts the favourite where it happens.
    const engagement: HomeFeedEngagementPayload = {
      kind: 'favorite',
      entityType,
      entityId,
      actorUserId: userId,
      at: new Date(),
    };
    this.events?.emit(HOME_FEED_ENGAGEMENT_EVENT, engagement);

    // Notify owner — goes through full pipeline: WebSocket + Push
    try {
      const ownerInfo = await this.resolveEntityOwner(entityType, entityId);
      if (ownerInfo && ownerInfo.ownerId !== userId) {
        await this.notifications.create({
          type: 'LISTING_FAVORITED',
          title: 'إعلانك أُعجب به',
          body: `أحد المستخدمين أضاف "${ownerInfo.title}" للمفضلة`,
          userId: ownerInfo.ownerId,
          data: { entityType, entityId },
        });
      }
    } catch (err) {
      this.logger.warn(`Failed to send favorite notification: ${(err as Error).message}`);
    }

    return { favorited: true };
  }

  async getUserFavorites(
    userId: string,
    entityType?: string,
    page = 1,
    limit = 20,
  ) {
    const skip = (page - 1) * limit;
    const where = {
      userId,
      ...(entityType ? { entityType } : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.favorite.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          listing: {
            include: {
              images: { orderBy: { order: 'asc' }, take: 5 },
              ...IMAGE_COUNT_INCLUDE,
              seller: { select: USER_SELECT },
              ...LOCATION_INCLUDE,
            },
          },
        },
      }),
      this.prisma.favorite.count({ where }),
    ]);

    // Enrich favorites with full entity data for proper card rendering
    const enriched = await Promise.all(
      items.map(async (fav) => {
        const base = {
          id: fav.id,
          entityType: fav.entityType,
          entityId: fav.entityId,
          createdAt: fav.createdAt,
        };

        if (fav.entityType === ENTITY_TYPES.LISTING) {
          if (!fav.listing || !isEntityPubliclyVisible('listing', fav.listing)) {
            return null;
          }
          return {
            ...base,
            listing: fav.listing,
            entity: {
              id: fav.listing.id,
              title: fav.listing.title,
              image: fav.listing.images?.[0]?.url || null,
            },
          };
        }

        const model = ENTITY_TYPE_TO_MODEL[fav.entityType];
        if (!model) {
          return null;
        }

        // Fetch full entity data so frontend can show badges/chips/details
        const fullEntity = await this.resolveFullEntity(fav.entityType, fav.entityId);
        if (!fullEntity || !isEntityPubliclyVisible(model, fullEntity)) {
          return null;
        }

        const entity = this.toEntitySummary(fav.entityType, fullEntity);

        return {
          ...base,
          listing: fav.listing,
          entity,
          // Full entity data keyed by type for frontend transformers
          ...(fullEntity && fav.entityType === ENTITY_TYPES.BUS_LISTING        ? { busListing: fullEntity }        : {}),
          ...(fullEntity && fav.entityType === ENTITY_TYPES.EQUIPMENT_LISTING  ? { equipmentListing: fullEntity }  : {}),
          ...(fullEntity && fav.entityType === ENTITY_TYPES.OPERATOR_LISTING   ? { operatorListing: fullEntity }   : {}),
          ...(fullEntity && fav.entityType === ENTITY_TYPES.SPARE_PART         ? { sparePart: fullEntity }         : {}),
          ...(fullEntity && fav.entityType === ENTITY_TYPES.CAR_SERVICE        ? { carService: fullEntity }        : {}),
          ...(fullEntity && fav.entityType === ENTITY_TYPES.JOB                ? { job: fullEntity }               : {}),
        };
      }),
    );

    const visibleFavorites = enriched.filter((item): item is NonNullable<typeof item> => item !== null);

    return {
      items: visibleFavorites,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async checkFavorite(entityType: string, entityId: string, userId: string) {
    const fav = await this.prisma.favorite.findUnique({
      where: {
        userId_entityType_entityId: { userId, entityType, entityId },
      },
    });

    return { favorited: !!fav };
  }

  async getUserFavoriteIds(userId: string, entityType?: string) {
    const where = { userId, ...(entityType ? { entityType } : {}) };
    const favs = await this.prisma.favorite.findMany({
      where,
      select: { entityType: true, entityId: true },
    });
    return favs.map((f) => `${f.entityType}:${f.entityId}`);
  }

  private async resolveEntityOwner(
    entityType: string,
    entityId: string,
  ): Promise<{ ownerId: string; title: string } | null> {
    try {
      switch (entityType) {
        case 'LISTING': {
          const r = await this.prisma.listing.findUnique({ where: { id: entityId }, select: { sellerId: true, title: true } });
          return r ? { ownerId: r.sellerId, title: r.title } : null;
        }
        case 'BUS_LISTING': {
          const r = await this.prisma.busListing.findFirst({
            where: { id: entityId, deletedAt: null },
            select: { userId: true, title: true },
          });
          return r ? { ownerId: r.userId, title: r.title } : null;
        }
        case 'EQUIPMENT_LISTING': {
          const r = await this.prisma.equipmentListing.findFirst({
            where: { id: entityId, deletedAt: null },
            select: { userId: true, title: true },
          });
          return r ? { ownerId: r.userId, title: r.title } : null;
        }
        case 'OPERATOR_LISTING': {
          const r = await this.prisma.operatorListing.findUnique({ where: { id: entityId }, select: { userId: true, title: true } });
          return r ? { ownerId: r.userId, title: r.title } : null;
        }
        case 'SPARE_PART': {
          const r = await this.prisma.sparePart.findFirst({
            where: { id: entityId, deletedAt: null },
            select: { sellerId: true, title: true },
          });
          return r ? { ownerId: r.sellerId, title: r.title } : null;
        }
        case 'CAR_SERVICE': {
          const r = await this.prisma.carService.findFirst({
            where: { id: entityId, deletedAt: null },
            select: { userId: true, title: true },
          });
          return r ? { ownerId: r.userId, title: r.title } : null;
        }
        case 'JOB': {
          const r = await this.prisma.driverJob.findUnique({ where: { id: entityId }, select: { userId: true, title: true } });
          return r ? { ownerId: r.userId, title: r.title } : null;
        }
        case 'TRANSPORT_REQUEST': {
          const r = await this.prisma.transportRequest.findUnique({ where: { id: entityId }, select: { userId: true, cargoDescription: true } });
          return r ? { ownerId: r.userId, title: r.cargoDescription } : null;
        }
        default:
          return null;
      }
    } catch {
      return null;
    }
  }

  private async resolveEntityTitle(
    entityType: string,
    entityId: string,
  ): Promise<string | null> {
    try {
      switch (entityType) {
        case 'LISTING': {
          const r = await this.prisma.listing.findUnique({ where: { id: entityId }, select: { title: true } });
          return r?.title || null;
        }
        case 'JOB': {
          const r = await this.prisma.driverJob.findUnique({ where: { id: entityId }, select: { title: true } });
          return r?.title || null;
        }
        case 'SPARE_PART': {
          const r = await this.prisma.sparePart.findFirst({
            where: { id: entityId, deletedAt: null },
            select: { title: true },
          });
          return r?.title || null;
        }
        case 'CAR_SERVICE': {
          const r = await this.prisma.carService.findFirst({
            where: { id: entityId, deletedAt: null },
            select: { title: true },
          });
          return r?.title || null;
        }
        case 'BUS_LISTING': {
          const r = await this.prisma.busListing.findFirst({
            where: { id: entityId, deletedAt: null },
            select: { title: true },
          });
          return r?.title || null;
        }
        case 'EQUIPMENT_LISTING': {
          const r = await this.prisma.equipmentListing.findFirst({
            where: { id: entityId, deletedAt: null },
            select: { title: true },
          });
          return r?.title || null;
        }
        case 'OPERATOR_LISTING': {
          const r = await this.prisma.operatorListing.findUnique({ where: { id: entityId }, select: { title: true } });
          return r?.title || null;
        }
        case 'TRANSPORT_REQUEST': {
          const r = await this.prisma.transportRequest.findUnique({ where: { id: entityId }, select: { cargoDescription: true } });
          return r?.cargoDescription || null;
        }
        default:
          return null;
      }
    } catch {
      return null;
    }
  }

  /**
   * The small `entity` summary ({ id, title, image }) of a favorite, built from the full
   * record resolveFullEntity already loaded (same row, images ordered by `order`), so each
   * favorite needs one query instead of two.
   */
  private toEntitySummary(
    entityType: string,
    full: Record<string, any>,
  ): { id: string; title: string; image: string | null } | null {
    switch (entityType) {
      case 'JOB':
      case 'OPERATOR_LISTING':
        return { id: full.id, title: full.title, image: null };
      case 'SPARE_PART':
      case 'CAR_SERVICE':
      case 'BUS_LISTING':
      case 'EQUIPMENT_LISTING':
        return { id: full.id, title: full.title, image: full.images?.[0]?.url || null };
      case 'TRANSPORT_REQUEST':
        return { id: full.id, title: full.cargoDescription, image: null };
      default:
        return null;
    }
  }

  /**
   * Returns the FULL entity record (all fields + images + user/seller)
   * so the frontend can run the proper category transformer and show
   * badges, chips, details, price, etc.
   */
  private async resolveFullEntity(
    entityType: string,
    entityId: string,
  ): Promise<Record<string, any> | null> {
    try {
      switch (entityType) {
        case 'BUS_LISTING': {
          return this.prisma.busListing.findFirst({
            where: { id: entityId, deletedAt: null },
            include: { ...IMAGES_INCLUDE, ...USER_INCLUDE, ...LOCATION_INCLUDE },
          });
        }
        case 'EQUIPMENT_LISTING': {
          return this.prisma.equipmentListing.findFirst({
            where: { id: entityId, deletedAt: null },
            include: { ...IMAGES_INCLUDE, ...USER_INCLUDE, ...LOCATION_INCLUDE },
          });
        }
        case 'OPERATOR_LISTING': {
          return this.prisma.operatorListing.findUnique({
            where: { id: entityId },
            include: { ...USER_INCLUDE, ...LOCATION_INCLUDE },
          });
        }
        case 'SPARE_PART': {
          return this.prisma.sparePart.findFirst({
            where: { id: entityId, deletedAt: null },
            include: { ...IMAGES_INCLUDE, ...SELLER_INCLUDE, ...LOCATION_INCLUDE },
          });
        }
        case 'CAR_SERVICE': {
          return this.prisma.carService.findFirst({
            where: { id: entityId, deletedAt: null },
            include: { ...IMAGES_INCLUDE, ...USER_INCLUDE, ...LOCATION_INCLUDE },
          });
        }
        case 'JOB': {
          return this.prisma.driverJob.findUnique({
            where: { id: entityId },
            include: { ...USER_INCLUDE, ...LOCATION_INCLUDE },
          });
        }
        case 'TRANSPORT_REQUEST': {
          return this.prisma.transportRequest.findUnique({
            where: { id: entityId },
            include: USER_INCLUDE,
          });
        }
        default:
          return null;
      }
    } catch {
      return null;
    }
  }
}
