import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Logger,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { LISTING_EVENTS, ListingEventPayload } from '../common/events/listing.events';
import { ListingStatus, Prisma, ReportTargetType } from '@prisma/client';
import { throwFieldValidationError } from '../common/validation/field-error.helper';
import {
  areImagesOptional,
  assertListingHasImagesForActive,
  assertListingHasImagesForCreate,
  lockListingRow,
} from '../common/validation/listing-images.guard';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { CreatePartDto } from './dto/create-part.dto';
import { UpdatePartDto } from './dto/update-part.dto';
import { QueryPartsDto } from './dto/query-parts.dto';
import { USER_SELECT, LIST_FIRST_IMAGE_AND_COUNT_INCLUDE } from '../common/utils/entity.utils';

import { GeoService } from '../locations/geo.service';
import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { SellerContactGate } from '../common/services/seller-contact-gate.service';
import { ActiveListingsLimitService } from '../common/services/active-listings-limit.service';
import { UserBlocksService } from '../moderation/user-blocks.service';
import { ContentFilterService } from '../moderation/content-filter.service';
import { stripDeprecatedContactFields } from '../common/utils/contact.utils';
import {
  assertPublicOrOwner,
  stripModerationFields,
  stripModerationFieldsIfPublic,
  VisibilityViewer,
} from '../common/public-visibility';
import {
  buildSimilarPriceWindow,
  executeSimilarListingsQuery,
} from '../common/utils/similar-listings.util';
import { incrementViewCount } from '../common/utils/view-count.helper';
import { PartMakesNormalizer } from './part-makes.normalizer';
import { SearchService } from '../search/search.service';
import { partsTextWhere } from '../search/search-text';
import { assertSectionDealType, MAX_IMAGES_BY_SECTION } from '../common/options';
import { executeOwnerStatusCommand } from '../common/listing-status/owner-status-write';

@Injectable()
export class PartsService {
  private readonly logger = new Logger(PartsService.name);

  constructor(
    private readonly geoService: GeoService,
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
    private readonly sellerContactGate: SellerContactGate,
    private readonly activeListingsLimitService: ActiveListingsLimitService,
    private readonly partMakesNormalizer: PartMakesNormalizer,
    private readonly redis?: RedisService,
    @Optional() private readonly userBlocks?: UserBlocksService,
    @Optional() private readonly contentFilter?: ContentFilterService,
    @Optional() private readonly search?: SearchService,
  ) {}

  private async invalidateCache() {
    if (!this.redis) return;
    await this.redis.delPattern('sparePart:similar:*');
  }

  private generateSlug(title: string): string {
    const base = title
      .toLowerCase()
      .trim()
      .replace(/[^\w\s-]/g, '')
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
    const suffix = Date.now().toString(36);
    return `${base}-${suffix}`;
  }

  async create(dto: CreatePartDto, sellerId: string) {
    const filterCheck = await this.contentFilter?.assertFieldsAllowed({
      title: dto.title,
      description: dto.description,
      partNumber: dto.partNumber,
      warrantyDuration: dto.warrantyDuration,
      compatibleMakes: dto.compatibleMakes,
      compatibleModels: dto.compatibleModels,
    });
    await this.sellerContactGate.assertCanPublish(sellerId);
    const cleanDto = stripDeprecatedContactFields(dto);
    assertSectionDealType('parts', cleanDto.dealType);
    if (cleanDto.yearFrom != null && cleanDto.yearTo != null && cleanDto.yearTo < cleanDto.yearFrom) {
      throwFieldValidationError(
        'yearTo',
        'OUT_OF_RANGE',
        'سنة النهاية يجب أن تكون أكبر من أو تساوي سنة البداية',
      );
    }
    assertListingHasImagesForCreate('parts', cleanDto.images, cleanDto.dealType);
    if (cleanDto.images && cleanDto.images.length > MAX_IMAGES_BY_SECTION.parts) {
      throwFieldValidationError(
        'images',
        'OUT_OF_RANGE',
        `لا يمكن تجاوز ${MAX_IMAGES_BY_SECTION.parts} صور`,
      );
    }
    await this.geoService.validateLocationPair(cleanDto.governorateId, cleanDto.wilayaId);

    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
    const duplicate = await this.prisma.sparePart.findFirst({
      where: {
        sellerId,
        title: cleanDto.title,
        description: cleanDto.description,
        partCategory: cleanDto.partCategory,
        price: new Prisma.Decimal(cleanDto.price),
        deletedAt: null,
        createdAt: { gte: fiveMinutesAgo },
      },
    });
    if (duplicate) {
      throw new ConflictException('تم نشر إعلان مشابه جداً مؤخراً. يرجى الانتظار قليلاً.');
    }

    const slug = this.generateSlug(cleanDto.title);
    const normalizedMakes = await this.partMakesNormalizer.normalize(dto.compatibleMakes ?? []);

    const part = await this.prisma.$transaction(async (tx) => {
      await this.activeListingsLimitService.assertWithinLimit(sellerId, tx, 'parts');
      const createdPart = await tx.sparePart.create({
        data: {
          title: dto.title,
          slug,
          description: dto.description,
          partCategory: dto.partCategory,
          dealType: cleanDto.dealType,
          condition: cleanDto.condition,
          partNumber: dto.partNumber,
          compatibleMakes: normalizedMakes,
          compatibleModels: dto.compatibleModels ?? [],
          yearFrom: dto.yearFrom,
          yearTo: dto.yearTo,
          isOriginal: cleanDto.isOriginal,
          price: new Prisma.Decimal(dto.price),
          currency: dto.currency ?? 'OMR',
          isPriceNegotiable: dto.isPriceNegotiable ?? false,
          governorateId: dto.governorateId,
          wilayaId: dto.wilayaId,
          latitude: dto.latitude,
          longitude: dto.longitude,
          whatsappEnabled: dto.whatsappEnabled ?? false,
          sellerId,
          hasWarranty: dto.hasWarranty,
          warrantyDuration: dto.warrantyDuration,
          quantity: dto.quantity,
          compatibleVehicleTypes: dto.compatibleVehicleTypes ?? [],
          ...(dto.images && dto.images.length > 0 && {
            images: {
              create: dto.images.map((url, i) => ({
                url,
                order: i,
                isPrimary: i === 0,
              })),
            },
          }),
        },
        include: {
          seller: { select: { id: true, username: true, displayName: true, avatarUrl: true, phone: true } },
          images: true,
          governorateRef: true,
          wilayaRef: true,
        },
      });

      await tx.outboxEvent.create({
        data: {
          entityType: ENTITY_TYPES.SPARE_PART,
          entityId: createdPart.id,
          action: 'UPSERT',
        },
      });

      return createdPart;
    });

    await this.invalidateCache();

    this.emitListingEvent(LISTING_EVENTS.CREATED, part, undefined, sellerId);

    if (filterCheck?.flagged) {
      await this.contentFilter?.reportFlaggedContent({
        targetType: ReportTargetType.LISTING,
        targetId: part.id,
        targetModel: 'sparePart',
        targetOwnerId: sellerId,
      });
    }

    return part;
  }

  async findAll(query: QueryPartsDto, viewerId?: string) {
    const page = parseInt(query.page ?? '1');
    const limit = Math.min(parseInt(query.limit ?? '20'), 50);
    const skip = (page - 1) * limit;

    const blockedIds = viewerId
      ? (await this.userBlocks?.getBlockedIdsByBlocker(viewerId)) ?? []
      : [];

    const where: Prisma.SparePartWhereInput = { status: 'ACTIVE', hiddenByOwnerStatus: false, hiddenByModeration: false, deletedAt: null };
    const and: Prisma.SparePartWhereInput[] = [];
    if (blockedIds.length > 0) and.push({ sellerId: { notIn: blockedIds } });
    const text = query.search?.trim();
    if (text) and.push(await this.textWhere(text));
    if (and.length > 0) where.AND = and;
    if (query.partCategory) where.partCategory = query.partCategory;
    if (query.dealType) {
      assertSectionDealType('parts', query.dealType);
      where.dealType = query.dealType;
    }
    if (query.condition) where.condition = query.condition;
    if (query.make) {
      const normalizedMake = await this.partMakesNormalizer.resolveFilterMake(query.make);
      if (normalizedMake === null) {
        return {
          items: [],
          meta: { total: 0, page, limit, totalPages: 0 },
        };
      }
      where.compatibleMakes = {
        hasSome: normalizedMake === 'all' ? ['all'] : [normalizedMake, 'all'],
      };
    }
    if (query.governorateId) where.governorateId = parseInt(query.governorateId);
    if (query.wilayaId) where.wilayaId = parseInt(query.wilayaId);
    if (query.sellerId) where.sellerId = query.sellerId;
    if (query.hasWarranty !== undefined) where.hasWarranty = query.hasWarranty;
    if (query.compatibleVehicleType) where.compatibleVehicleTypes = { has: query.compatibleVehicleType };
    if (query.partNumber) where.partNumber = { contains: query.partNumber, mode: 'insensitive' };
    if (query.isOriginal !== undefined) where.isOriginal = query.isOriginal === 'true';
    if (query.minPrice || query.maxPrice) {
      where.price = {};
      if (query.minPrice) where.price.gte = new Prisma.Decimal(query.minPrice);
      if (query.maxPrice) where.price.lte = new Prisma.Decimal(query.maxPrice);
    }

    const sortOrder = (query.sortOrder?.toLowerCase() === 'asc' ? 'asc' : 'desc') as 'asc' | 'desc';
    const orderBy: Prisma.SparePartOrderByWithRelationInput =
      query.sortBy === 'price'
        ? { price: sortOrder }
        : query.sortBy === 'viewCount'
          ? { viewCount: sortOrder }
          : { createdAt: 'desc' };

    const [items, total] = await Promise.all([
      this.prisma.sparePart.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        include: {
          seller: { select: USER_SELECT },
          ...LIST_FIRST_IMAGE_AND_COUNT_INCLUDE,
          governorateRef: true,
          wilayaRef: true,
        },
      }),
      this.prisma.sparePart.count({ where }),
    ]);

    return {
      items: items.map((item) => stripModerationFields(item as unknown as Record<string, unknown>)),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  /** Meilisearch decides which parts match a text; PostgreSQL when it is unavailable. */
  private async textWhere(text: string): Promise<Prisma.SparePartWhereInput> {
    const ids = await this.search?.matchingIds('parts', text);
    return ids ? { id: { in: ids } } : partsTextWhere(text, this.partMakesNormalizer);
  }

  async findSimilar(id: string, limit = 8, viewer?: VisibilityViewer | string | null) {
    return executeSimilarListingsQuery({
      model: 'sparePart',
      delegate: this.prisma.sparePart,
      id,
      limit,
      viewer,
      notFoundMessage: 'قطعة الغيار غير موجودة',
      ownerField: 'sellerId',
      redis: this.redis,
      cachePrefix: 'sparePart',
      originalSelect: {
        id: true,
        status: true,
        sellerId: true,
        hiddenByOwnerStatus: true,
        hiddenByModeration: true,
        deletedAt: true,
        partCategory: true,
        compatibleMakes: true,
        price: true,
      },
      buildSearch: (original) => {
        const priceWindow = buildSimilarPriceWindow('price', original.price);
        const makes = Array.isArray(original.compatibleMakes)
          ? original.compatibleMakes.filter(Boolean)
          : [];
        const narrowWhere: Record<string, any> = { ...priceWindow };
        if (makes.length > 0) {
          narrowWhere.compatibleMakes = { hasSome: makes };
        }
        const hasNarrowConstraints = Object.keys(narrowWhere).length > 0;

        return {
          baseWhere: {
            status: 'ACTIVE',
            deletedAt: null,
            hiddenByOwnerStatus: false,
            hiddenByModeration: false,
            partCategory: original.partCategory,
          },
          narrowWhere,
          broaderWhere: hasNarrowConstraints ? {} : undefined,
          referencePrice: original.price,
          priceOf: (row) => row.price,
          query: {
            include: {
              seller: { select: USER_SELECT },
              ...LIST_FIRST_IMAGE_AND_COUNT_INCLUDE,
              governorateRef: true,
              wilayaRef: true,
            },
          },
        };
      },
    });
  }

  async findOne(id: string, viewer?: VisibilityViewer | string | null, ip?: string) {
    const part = await this.prisma.sparePart.findUnique({
      where: { id },
      include: {
        seller: { select: USER_SELECT },
        images: { orderBy: { order: 'asc' } },
        governorateRef: true,
        wilayaRef: true,
      },
    });
    if (!part || part.deletedAt) throw new NotFoundException('قطعة الغيار غير موجودة');

    assertPublicOrOwner('sparePart', part, part.sellerId, viewer, 'قطعة الغيار غير موجودة');

    const shouldCount = this.redis
      ? await incrementViewCount(this.redis, ENTITY_TYPES.SPARE_PART, id, ip)
      : true;
    if (shouldCount) {
      await this.prisma.sparePart.update({ where: { id }, data: { viewCount: { increment: 1 } } });
    }
    return stripModerationFieldsIfPublic(part as unknown as Record<string, unknown>, part.sellerId, viewer);
  }

  async myParts(userId: string) {
    return this.prisma.sparePart.findMany({
      where: { sellerId: userId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      include: {
        ...LIST_FIRST_IMAGE_AND_COUNT_INCLUDE,
        governorateRef: true,
        wilayaRef: true,
      },
    });
  }

  async update(id: string, userId: string, dto: UpdatePartDto) {
    const filterCheck = await this.contentFilter?.assertFieldsAllowed({
      title: dto.title,
      description: dto.description,
      partNumber: dto.partNumber,
      warrantyDuration: dto.warrantyDuration,
      compatibleMakes: dto.compatibleMakes,
      compatibleModels: dto.compatibleModels,
    });
    const part = await this.prisma.sparePart.findUnique({ where: { id } });
    if (!part || part.deletedAt) throw new NotFoundException('قطعة الغيار غير موجودة');
    if (part.sellerId !== userId) throw new ForbiddenException('غير مصرح لك بتعديل هذا الإعلان');
    if (part.status === 'SUSPENDED' || part.status === 'SOLD') {
      throw new ForbiddenException('لا يمكن تعديل إعلان موقوف أو مباع');
    }

    const cleanDto = stripDeprecatedContactFields(dto);

    const nextGovId = cleanDto.governorateId !== undefined ? cleanDto.governorateId : part.governorateId;
    const nextWilayaId = cleanDto.wilayaId !== undefined ? cleanDto.wilayaId : part.wilayaId;
    if (nextGovId || nextWilayaId) {
      await this.geoService.validateLocationPair(nextGovId ?? undefined, nextWilayaId ?? undefined);
    }

    const data: Record<string, unknown> = {};
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.partCategory !== undefined) data.partCategory = dto.partCategory;
    const effectiveDealType = dto.dealType ?? part.dealType;
    assertSectionDealType('parts', effectiveDealType);
    if (dto.dealType !== undefined) data.dealType = dto.dealType;
    if (dto.condition !== undefined) data.condition = dto.condition;
    if (dto.partNumber !== undefined) data.partNumber = dto.partNumber;
    if (dto.compatibleMakes !== undefined) {
      data.compatibleMakes = await this.partMakesNormalizer.normalize(dto.compatibleMakes);
    }
    if (dto.compatibleModels !== undefined) data.compatibleModels = dto.compatibleModels;
    const effectiveYearFrom = dto.yearFrom !== undefined ? dto.yearFrom : part.yearFrom;
    const effectiveYearTo = dto.yearTo !== undefined ? dto.yearTo : part.yearTo;
    if (effectiveYearFrom != null && effectiveYearTo != null && effectiveYearTo < effectiveYearFrom) {
      throwFieldValidationError(
        'yearTo',
        'OUT_OF_RANGE',
        'سنة النهاية يجب أن تكون أكبر من أو تساوي سنة البداية',
      );
    }

    if (dto.yearFrom !== undefined) data.yearFrom = dto.yearFrom;
    if (dto.yearTo !== undefined) data.yearTo = dto.yearTo;
    if (dto.isOriginal !== undefined) data.isOriginal = dto.isOriginal;
    if (dto.price !== undefined) data.price = new Prisma.Decimal(dto.price);
    if (dto.currency !== undefined) data.currency = dto.currency;
    if (dto.isPriceNegotiable !== undefined) data.isPriceNegotiable = dto.isPriceNegotiable;
    if (dto.governorateId !== undefined) data.governorateId = dto.governorateId;
    if (dto.wilayaId !== undefined) data.wilayaId = dto.wilayaId;
    if (dto.latitude !== undefined) data.latitude = dto.latitude;
    if (dto.longitude !== undefined) data.longitude = dto.longitude;
    if (dto.whatsappEnabled !== undefined) data.whatsappEnabled = dto.whatsappEnabled;
    if (dto.hasWarranty !== undefined) data.hasWarranty = dto.hasWarranty;
    if (dto.warrantyDuration !== undefined) data.warrantyDuration = dto.warrantyDuration;
    if (dto.quantity !== undefined) data.quantity = dto.quantity;
    if (dto.compatibleVehicleTypes !== undefined) data.compatibleVehicleTypes = dto.compatibleVehicleTypes;

    if (dto.version != null && part.version !== dto.version) {
      throw new ConflictException('تم تعديل الإعلان من قبل مستخدم آخر أو أن النسخة غير متطابقة.');
    }
    data.version = { increment: 1 };

    // The status in the filter stops an edit that races a mark-sold from reaching the sold part.
    const whereClause: Prisma.SparePartWhereUniqueInput = {
      id,
      status: part.status,
      deletedAt: null,
      ...(dto.version != null && { version: dto.version }),
    };

    let updated;
    try {
      updated = await this.prisma.$transaction(async (tx) => {
        if (dto.dealType !== undefined) {
          await lockListingRow(tx, 'parts', id);
          const locked = await tx.sparePart.findUnique({
            where: { id },
            select: { status: true, dealType: true },
          });
          if (!locked) {
            throw new NotFoundException('قطعة الغيار غير موجودة');
          }
          const effectiveLockedDealType = dto.dealType ?? locked.dealType;
          if (locked.status === 'ACTIVE' && !areImagesOptional('parts', effectiveLockedDealType)) {
            const imageCount = await tx.sparePartImage.count({ where: { sparePartId: id } });
            assertListingHasImagesForActive('parts', imageCount, effectiveLockedDealType);
          }
        }
        const res = await tx.sparePart.update({
          where: whereClause,
          data,
          include: {
            images: { take: 1, orderBy: { order: 'asc' } },
            governorateRef: true,
            wilayaRef: true,
          },
        });

        await tx.outboxEvent.create({
          data: {
            entityType: ENTITY_TYPES.SPARE_PART,
            entityId: res.id,
            action: 'UPSERT',
          },
        });

        return res;
      });
    } catch (e: any) {
      if (e?.code === 'P2025' || (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025')) {
        const check = await this.prisma.sparePart.findUnique({ where: { id } });
        if (!check || check.deletedAt != null) {
          throw new NotFoundException('قطعة الغيار غير موجودة');
        }
        throw new ConflictException('تم تعديل الإعلان من قبل مستخدم آخر أو أن النسخة غير متطابقة.');
      }
      throw e;
    }

    await this.invalidateCache();

    this.emitListingEvent(LISTING_EVENTS.UPDATED, updated, undefined, userId);

    if (filterCheck?.flagged) {
      await this.contentFilter?.reportFlaggedContent({
        targetType: ReportTargetType.LISTING,
        targetId: updated.id,
        targetModel: 'sparePart',
        targetOwnerId: userId,
      });
    }

    return updated;
  }

  async archive(id: string, userId: string, version: number) {
    return this.changeOwnerStatus(id, userId, 'ARCHIVED', version);
  }

  async restore(id: string, userId: string, version: number) {
    return this.changeOwnerStatus(id, userId, 'ACTIVE', version);
  }

  async markSold(id: string, userId: string, version: number) {
    return this.changeOwnerStatus(id, userId, 'SOLD', version);
  }

  private async changeOwnerStatus(id: string, userId: string, to: ListingStatus, version: number) {
    return executeOwnerStatusCommand(
      {
        prisma: this.prisma,
        sellerContactGate: this.sellerContactGate,
        activeListingsLimit: this.activeListingsLimitService,
      },
      {
        section: 'parts',
        entityType: ENTITY_TYPES.SPARE_PART,
        id,
        userId,
        to,
        version,
        messages: { notFound: 'قطعة الغيار غير موجودة', notOwner: 'غير مصرح لك بتعديل هذا الإعلان' },
        load: async () => {
          const part = await this.prisma.sparePart.findUnique({ where: { id } });
          if (!part) return null;
          const { sellerId: ownerId, status, dealType } = part;
          return { ownerId, status, dealType, isDeleted: Boolean(part.deletedAt) };
        },
        countImages: (tx) => tx.sparePartImage.count({ where: { sparePartId: id } }),
        write: (tx, change) =>
          tx.sparePart.update({
            where: { id, version: change.version, status: change.from, deletedAt: null },
            data: { status: change.to, version: { increment: 1 } },
          }),
        afterCommit: async (part) => {
          await this.invalidateCache();
          this.emitListingEvent(LISTING_EVENTS.STATUS_CHANGED, part, to, userId);
        },
      },
    );
  }

  async remove(id: string, userId: string) {
    const part = await this.prisma.sparePart.findUnique({ where: { id } });
    if (!part || part.deletedAt) throw new NotFoundException('قطعة الغيار غير موجودة');
    if (part.sellerId !== userId) throw new ForbiddenException('غير مصرح لك بحذف هذا الإعلان');

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.sparePart.update({
          where: { id, deletedAt: null },
          data: {
            deletedAt: new Date(),
            version: { increment: 1 },
          },
        });
        await tx.outboxEvent.create({
          data: {
            entityType: ENTITY_TYPES.SPARE_PART,
            entityId: id,
            action: 'DELETE',
          },
        });
      });
    } catch (e: any) {
      if (e?.code === 'P2025' || (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025')) {
        throw new NotFoundException('قطعة الغيار غير موجودة');
      }
      throw e;
    }

    // Clean up orphaned conversations & favorites
    await this.prisma.cleanupPolymorphicOrphans('SPARE_PART', id);

    await this.invalidateCache();

    this.emitListingEvent(LISTING_EVENTS.DELETED, part, undefined, userId);

    return { message: 'تم حذف الإعلان بنجاح' };
  }
  private emitListingEvent(event: string, item: any, status?: string, actorId?: string) {
    try {
      const payload: ListingEventPayload = {
        entityType: ENTITY_TYPES.SPARE_PART,
        listingId: item.id,
        title: item.title,
        userId: item.sellerId,
        status,
        actorId,
      };
      this.eventEmitter.emit(event, payload);
    } catch (err) {
      this.logger.error(`Failed to emit ${event}`, err);
    }
  }
}
