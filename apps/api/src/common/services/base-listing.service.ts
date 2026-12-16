import {
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ListingStatus, Prisma } from '@prisma/client';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';

import { generateSlug, LIST_FIRST_IMAGE_AND_COUNT_INCLUDE } from '../utils/entity.utils';
import { incrementViewCount } from '../utils/view-count.helper';
import { LISTING_EVENTS, ListingEventPayload } from '../events/listing.events';
import { USER_SELECT_PUBLIC, USER_SELECT_LISTING_PUBLIC } from '../constants/user-select.constant';
import { stripDeprecatedContactFields } from '../utils/contact.utils';
import { SellerContactGate } from './seller-contact-gate.service';
import { ActiveListingsLimitService, ListingVertical } from './active-listings-limit.service';
import {
  assertPublicOrOwner,
  stripModerationFields,
  stripModerationFieldsIfPublic,
  VisibilityViewer,
} from '../public-visibility';
import { UserBlocksService } from '../../moderation/user-blocks.service';
import {
  assertListingHasImagesForActive,
  ImageGuardSection,
} from '../validation/listing-images.guard';

export interface ListingConfig {
  /** Prisma model accessor name, e.g. 'carService' */
  modelName: string;
  /** Meilisearch index name */
  meiliIndex: string;
  /** Entity type for polymorphic cleanup, e.g. 'CAR_SERVICE' */
  entityType: string;
  /** 404 message */
  notFoundMsg: string;
  /** Fields that need Prisma.Decimal conversion on update */
  decimalFields?: string[];
  /** Fields that need Date conversion on update */
  dateFields?: string[];
  /** Optional vertical for rate limiting (defaults to 'services') */
  vertical?: ListingVertical;
}

const LIST_CACHE_TTL = 300;    // 5 minutes
const DETAIL_CACHE_TTL = 600;  // 10 minutes

// Use centralised constants — see common/constants/user-select.constant.ts

/**
 * Abstract base class for marketplace listing services:
 * Services.
 *
 * Subclasses only need to:
 *  1. Define `config` (model name, meili index, entity type, etc.)
 *  2. Implement `buildCreateData(dto, slug, userId)` — maps DTO → Prisma create data
 *  3. Implement `buildMeiliDoc(item)` — maps DB record → Meilisearch document
 *  4. Implement `buildWhereFilter(query)` — maps query DTO → Prisma where clause
 *  5. Optionally implement `getListInclude()` / `getDetailInclude()` for custom includes
 */
export abstract class BaseListingService {
  protected readonly logger: Logger;

  constructor(
    protected readonly prisma: PrismaService,
    protected readonly redis: RedisService,
    protected readonly eventEmitter: EventEmitter2,
    protected readonly sellerContactGate?: SellerContactGate,
    protected readonly activeListingsLimitService?: ActiveListingsLimitService,
    protected readonly userBlocks?: UserBlocksService,
  ) {
    this.logger = new Logger(this.constructor.name);
  }

  protected abstract readonly config: ListingConfig;

  protected abstract buildCreateData(dto: any, slug: string, userId: string): any;
  protected abstract buildMeiliDoc(item: any): Record<string, any>;
  protected abstract buildWhereFilter(query: any): any;

  // ──────────────────────────────────
  // Prisma model accessor (dynamic)
  // ──────────────────────────────────
  protected get model(): any {
    return (this.prisma as any)[this.config.modelName];
  }

  private cacheKey(suffix: string): string {
    return `${this.config.modelName}:${suffix}`;
  }

  // ──────────────────────────────────
  // Include configs — override in subclass if needed
  // ──────────────────────────────────
  protected getListInclude(): any {
    return {
      user: { select: USER_SELECT_PUBLIC },
      ...LIST_FIRST_IMAGE_AND_COUNT_INCLUDE,
      governorateRef: true,
      wilayaRef: true,
    };
  }

  protected getDetailInclude(): any {
    return {
      user: { select: USER_SELECT_LISTING_PUBLIC },
      images: { orderBy: { order: 'asc' } },
      governorateRef: true,
      wilayaRef: true,
    };
  }

  protected getCreateInclude(): any {
    return {
      user: { select: USER_SELECT_PUBLIC },
      images: true,
      governorateRef: true,
      wilayaRef: true,
    };
  }

  // ══════════════════════════════════
  // CREATE
  // ══════════════════════════════════
  async create(dto: any, userId: string) {
    if (this.sellerContactGate) {
      await this.sellerContactGate.assertCanPublish(userId);
    }
    const cleanDto = stripDeprecatedContactFields(dto);
    const slug = generateSlug(cleanDto.title);
    const data = this.buildCreateData(cleanDto, slug, userId);

    const item = await this.prisma.$transaction(async (tx) => {
      if (this.activeListingsLimitService) {
        await this.activeListingsLimitService.assertWithinLimit(userId, tx, this.config.vertical ?? 'services');
      }
      const createdItem = await (tx as any)[this.config.modelName].create({
        data,
        include: this.getCreateInclude(),
      });

      await tx.outboxEvent.create({
        data: {
          entityType: this.config.entityType,
          entityId: createdItem.id,
          action: 'UPSERT',
        },
      });

      return createdItem;
    });


    // Invalidate list cache
    await this.redis.delPattern(this.cacheKey('list:*'));
    await this.redis.delPattern(this.cacheKey('similar:*'));

    // Emit event
    this.emitEvent(LISTING_EVENTS.CREATED, item, undefined, userId);

    return item;
  }

  protected async getBlockedUserIds(viewerId?: string): Promise<string[]> {
    return viewerId
      ? (await this.userBlocks?.getBlockedIdsByBlocker(viewerId)) ?? []
      : [];
  }

  protected buildPublicListWhere(query: any, blockedIds: string[]): Record<string, any> {
    const where: Record<string, any> = {
      status: 'ACTIVE',
      hiddenByOwnerStatus: false,
      hiddenByModeration: false,
      deletedAt: null,
      ...this.buildWhereFilter(query),
    };
    if (blockedIds.length > 0) {
      where.AND = [
        ...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []),
        { userId: { notIn: blockedIds } },
      ];
    }
    return where;
  }

  // ══════════════════════════════════
  // FIND ALL (paginated + filtered + cached)
  // ══════════════════════════════════
  async findAll(query: any, viewerId?: string) {
    const page = parseInt(query.page ?? '1');
    const limit = Math.min(parseInt(query.limit ?? '20'), 50);
    const skip = (page - 1) * limit;

    const blockedIds = await this.getBlockedUserIds(viewerId);

    // Cache key based on query hash (bypass shared cache when blocker filter is active)
    const queryHash = Buffer.from(JSON.stringify(query)).toString('base64url');
    const cacheKey = this.cacheKey(`list:${queryHash}`);
    if (blockedIds.length === 0) {
      const cached = await this.redis.get<any>(cacheKey);
      if (cached) return cached;
    }

    const where = this.buildPublicListWhere(query, blockedIds);

    const [items, total] = await Promise.all([
      this.model.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: this.getListInclude(),
      }),
      this.model.count({ where }),
    ]);

    const result = {
      items: items.map((item: Record<string, unknown>) => stripModerationFields(item)),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
    if (blockedIds.length === 0) {
      await this.redis.set(cacheKey, result, LIST_CACHE_TTL);
    }
    return result;
  }

  // ══════════════════════════════════
  // FIND ONE (with rate-limited viewCount + cache)
  // ══════════════════════════════════
  async findOne(id: string, ip?: string, viewer?: VisibilityViewer | string | null) {
    const cacheKey = this.cacheKey(`detail:${id}`);
    const cached = await this.redis.get<any>(cacheKey);

    let item: any;
    if (cached) {
      item = cached;
    } else {
      item = await this.model.findUnique({
        where: { id },
        include: this.getDetailInclude(),
      });
      if (!item || item.deletedAt) throw new NotFoundException(this.config.notFoundMsg);
      await this.redis.set(cacheKey, item, DETAIL_CACHE_TTL);
    }

    if (item.deletedAt) throw new NotFoundException(this.config.notFoundMsg);
    assertPublicOrOwner(this.config.modelName as any, item, item.userId, viewer, this.config.notFoundMsg);

    // Rate-limited view increment
    const shouldCount = await incrementViewCount(
      this.redis, this.config.entityType, id, ip,
    );
    if (shouldCount) {
      await this.model.update({ where: { id }, data: { viewCount: { increment: 1 } } });
    }

    return stripModerationFieldsIfPublic(item, item.userId, viewer);
  }

  // ══════════════════════════════════
  // FIND BY SLUG
  // ══════════════════════════════════
  async findBySlug(slug: string, ip?: string, viewer?: VisibilityViewer | string | null) {
    const item = await this.model.findUnique({
      where: { slug },
      include: this.getDetailInclude(),
    });
    if (!item || item.deletedAt) throw new NotFoundException(this.config.notFoundMsg);

    assertPublicOrOwner(this.config.modelName as any, item, item.userId, viewer, this.config.notFoundMsg);

    // Rate-limited view increment
    const shouldCount = await incrementViewCount(
      this.redis, this.config.entityType, item.id, ip,
    );
    if (shouldCount) {
      await this.model.update({ where: { id: item.id }, data: { viewCount: { increment: 1 } } });
    }

    return stripModerationFieldsIfPublic(item, item.userId, viewer);
  }

  // ══════════════════════════════════
  // MY LISTINGS (paginated)
  // ══════════════════════════════════
  async myListings(userId: string, page = 1, limit = 20) {
    const take = Math.min(limit, 50);
    const skip = (page - 1) * take;

    const [items, total] = await Promise.all([
      this.model.findMany({
        where: { userId, deletedAt: null },
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: this.getListInclude(),
      }),
      this.model.count({ where: { userId, deletedAt: null } }),
    ]);

    return { items, meta: { total, page, limit: take, totalPages: Math.ceil(total / take) } };
  }

  // ══════════════════════════════════
  // UPDATE (safe field mapping)
  // ══════════════════════════════════
  async update(id: string, userId: string, dto: Record<string, any>) {
    const existing = await this.model.findUnique({ where: { id } });
    if (!existing || existing.deletedAt) throw new NotFoundException(this.config.notFoundMsg);
    if (existing.userId !== userId)
      throw new ForbiddenException('غير مصرح لك بتعديل هذا الإعلان');

    const data: Record<string, unknown> = {};
    const decimals = new Set(this.config.decimalFields ?? []);
    const dates = new Set(this.config.dateFields ?? []);

    const cleanDto = stripDeprecatedContactFields(dto);
    const becomesPublicActive =
      cleanDto.status === 'ACTIVE' &&
      (existing.status !== 'ACTIVE' || existing.hiddenByOwnerStatus === true);

    if (cleanDto.status === 'ACTIVE' && this.sellerContactGate) {
      await this.sellerContactGate.assertCanPublish(userId);
    }
    for (const [key, val] of Object.entries(cleanDto)) {
      if (val === undefined || key === 'version') continue;
      if (decimals.has(key)) {
        // null clears an optional price; new Prisma.Decimal(null) would throw.
        data[key] = val === null ? null : new Prisma.Decimal(val as number);
      } else if (dates.has(key)) {
        data[key] = new Date(val as string);
      } else {
        data[key] = val;
      }
    }

    if (cleanDto.version != null && existing.version !== cleanDto.version) {
      throw new ConflictException('تم تعديل الإعلان من قبل مستخدم آخر أو أن النسخة غير متطابقة.');
    }
    data.version = { increment: 1 };

    const guardVersion = cleanDto.version != null ? cleanDto.version : undefined;
    const whereClause = guardVersion != null
      ? { id, version: guardVersion, deletedAt: null }
      : { id, deletedAt: null };

    let updated;
    try {
      updated = await this.prisma.$transaction(async (tx) => {
        if (becomesPublicActive && this.activeListingsLimitService) {
          await this.activeListingsLimitService.assertWithinLimit(userId, tx, this.config.vertical ?? 'services');
        }
        const res = await (tx as any)[this.config.modelName].update({
          where: whereClause,
          data,
          include: this.getListInclude(),
        });

        await tx.outboxEvent.create({
          data: {
            entityType: this.config.entityType,
            entityId: res.id,
            action: 'UPSERT',
          },
        });

        return res;
      });
    } catch (e: any) {
      if (e?.code === 'P2025' || (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025')) {
        const check = await this.model.findUnique({ where: { id } });
        if (!check || check.deletedAt != null) {
          throw new NotFoundException(this.config.notFoundMsg);
        }
        throw new ConflictException('تم تعديل الإعلان من قبل مستخدم آخر أو أن النسخة غير متطابقة.');
      }
      throw e;
    }

    // Invalidate caches
    await this.redis.del(this.cacheKey(`detail:${id}`));
    await this.redis.delPattern(this.cacheKey('list:*'));
    await this.redis.delPattern(this.cacheKey('similar:*'));

    // Emit event
    this.emitEvent(LISTING_EVENTS.UPDATED, updated, undefined, userId);

    return updated;
  }

  // ══════════════════════════════════
  // REMOVE
  // ══════════════════════════════════
  async remove(id: string, userId: string) {
    const existing = await this.model.findUnique({ where: { id } });
    if (!existing || existing.deletedAt) throw new NotFoundException(this.config.notFoundMsg);
    if (existing.userId !== userId)
      throw new ForbiddenException('غير مصرح لك بحذف هذا الإعلان');

    try {
      await this.prisma.$transaction(async (tx) => {
        await (tx as any)[this.config.modelName].update({
          where: { id, deletedAt: null },
          data: {
            deletedAt: new Date(),
            version: { increment: 1 },
          },
        });
        await tx.outboxEvent.create({
          data: {
            entityType: this.config.entityType,
            entityId: id,
            action: 'DELETE',
          },
        });
      });
    } catch (e: any) {
      if (e?.code === 'P2025' || (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025')) {
        throw new NotFoundException(this.config.notFoundMsg);
      }
      throw e;
    }
    await this.prisma.cleanupPolymorphicOrphans(this.config.entityType, id);

    // Invalidate caches
    await this.redis.del(this.cacheKey(`detail:${id}`));
    await this.redis.delPattern(this.cacheKey('list:*'));
    await this.redis.delPattern(this.cacheKey('similar:*'));

    // Emit event
    this.emitEvent(LISTING_EVENTS.DELETED, existing, undefined, userId);

    return { message: 'تم حذف الإعلان بنجاح' };
  }

  private toImageGuardSection(vertical?: ListingVertical): ImageGuardSection {
    if (
      vertical === 'cars' ||
      vertical === 'buses' ||
      vertical === 'equipment' ||
      vertical === 'parts' ||
      vertical === 'services'
    ) {
      return vertical;
    }
    return 'services';
  }

  protected async countImagesInTx(
    tx: Prisma.TransactionClient,
    id: string,
  ): Promise<number> {
    if (this.config.modelName === 'carService') {
      return tx.carServiceImage.count({ where: { carServiceId: id } });
    }
    if (this.config.modelName === 'sparePart') {
      return tx.sparePartImage.count({ where: { sparePartId: id } });
    }
    if (this.config.modelName === 'busListing') {
      return tx.busListingImage.count({ where: { busListingId: id } });
    }
    if (this.config.modelName === 'equipmentListing') {
      return tx.equipmentListingImage.count({ where: { equipmentListingId: id } });
    }
    return tx.listingImage.count({ where: { listingId: id } });
  }

  protected async updateStatusInTx(
    tx: Prisma.TransactionClient,
    id: string,
    status: ListingStatus,
  ): Promise<{ id: string; title: string; userId?: string; sellerId?: string }> {
    if (this.config.modelName === 'carService') {
      return tx.carService.update({ where: { id }, data: { status } });
    }
    if (this.config.modelName === 'sparePart') {
      return tx.sparePart.update({ where: { id }, data: { status } });
    }
    if (this.config.modelName === 'busListing') {
      return tx.busListing.update({ where: { id }, data: { status } });
    }
    if (this.config.modelName === 'equipmentListing') {
      return tx.equipmentListing.update({ where: { id }, data: { status } });
    }
    return tx.listing.update({ where: { id }, data: { status } });
  }

  // ══════════════════════════════════
  // TOGGLE STATUS (ACTIVE ↔ ARCHIVED)
  // ══════════════════════════════════
  async toggleStatus(id: string, userId: string) {
    const existing = await this.model.findUnique({ where: { id } });
    if (!existing || existing.deletedAt) throw new NotFoundException(this.config.notFoundMsg);
    if (existing.userId !== userId)
      throw new ForbiddenException('غير مصرح لك بتعديل حالة هذا الإعلان');

    const newStatus: ListingStatus = existing.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE';
    if (newStatus === 'ACTIVE' && this.sellerContactGate) {
      await this.sellerContactGate.assertCanPublish(userId);
    }
    const section = this.toImageGuardSection(this.config.vertical);
    const updated = await this.prisma.$transaction(async (tx) => {
      if (newStatus === 'ACTIVE') {
        const imageCount = await this.countImagesInTx(tx, id);
        assertListingHasImagesForActive(section, imageCount, existing.dealType);
      }
      if (newStatus === 'ACTIVE' && this.activeListingsLimitService) {
        await this.activeListingsLimitService.assertWithinLimit(userId, tx, this.config.vertical ?? 'services');
      }
      const res = await this.updateStatusInTx(tx, id, newStatus);

      await tx.outboxEvent.create({
        data: {
          entityType: this.config.entityType,
          entityId: res.id,
          action: 'UPSERT',
        },
      });

      return res;
    });

    // Invalidate caches
    await this.redis.del(this.cacheKey(`detail:${id}`));
    await this.redis.delPattern(this.cacheKey('list:*'));
    await this.redis.delPattern(this.cacheKey('similar:*'));

    // Emit event
    this.emitEvent(LISTING_EVENTS.STATUS_CHANGED, updated, newStatus, userId);

    return { message: `تم تغيير الحالة إلى ${newStatus}`, status: newStatus };
  }

  // ══════════════════════════════════
  // EVENT EMITTER HELPER
  // ══════════════════════════════════
  private emitEvent(event: string, item: any, status?: string, actorId?: string) {
    try {
      const payload: ListingEventPayload = {
        entityType: this.config.entityType,
        listingId: item.id,
        title: item.title,
        userId: item.userId,
        status,
        actorId,
      };
      this.eventEmitter.emit(event, payload);
    } catch (err) {
      this.logger.error(`Failed to emit ${event}`, err);
    }
  }
}
