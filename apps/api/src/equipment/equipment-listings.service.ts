import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  BadRequestException,
  InternalServerErrorException,
  Logger,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { LISTING_EVENTS, ListingEventPayload } from '../common/events/listing.events';
import { Prisma, EquipmentType, ListingStatus, ReportTargetType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateEquipmentListingDto } from './dto/create-equipment-listing.dto';
import { UpdateEquipmentListingDto } from './dto/update-equipment-listing.dto';
import { QueryEquipmentListingsDto } from './dto/query-equipment-listings.dto';
import { USER_SELECT, LIST_FIRST_IMAGE_AND_COUNT_INCLUDE, MAX_IMAGES_PER_LISTING, generateSlug } from './equipment.utils';

import { GeoService } from '../locations/geo.service';
import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { SellerContactGate } from '../common/services/seller-contact-gate.service';
import { ActiveListingsLimitService } from '../common/services/active-listings-limit.service';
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
import { EquipmentViewCounterService } from './equipment-view-counter.service';
import { trimEquipmentMake } from '../common/options';
import { throwFieldValidationError } from '../common/validation/field-error.helper';
import {
  areImagesOptional,
  assertCanDeleteActiveImage,
  assertListingHasImagesForActive,
  assertListingHasImagesForCreate,
  lockListingRow,
} from '../common/validation/listing-images.guard';
import { UserBlocksService } from '../moderation/user-blocks.service';
import { ContentFilterService } from '../moderation/content-filter.service';

const ALLOWED_TRANSITIONS: Record<string, ListingStatus[]> = {
  DRAFT:     ['ACTIVE'],
  ACTIVE:    ['SOLD', 'RENTED', 'ARCHIVED', 'SUSPENDED'],
  ARCHIVED:  ['ACTIVE'],
  RENTED:    ['ACTIVE'],
  SOLD:      [],
  SUSPENDED: [],
};

@Injectable()
export class EquipmentListingsService {
  private readonly logger = new Logger(EquipmentListingsService.name);

  constructor(
    private readonly geoService: GeoService,
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
    private readonly sellerContactGate: SellerContactGate,
    private readonly activeListingsLimitService: ActiveListingsLimitService,
    private readonly viewCounterService: EquipmentViewCounterService,
    @Optional() private readonly userBlocks?: UserBlocksService,
    @Optional() private readonly contentFilter?: ContentFilterService,
  ) {}

  private validateEquipmentBusinessRules(fields: {
    dealType: string;
    price?: number | null;
    dailyPrice?: number | null;
    monthlyPrice?: number | null;
    make?: string | null;
    model?: string | null;
    year?: number | null;
    condition?: string | null;
  }): void {
    if (fields.dealType === 'SALE') {
      if (!fields.price || fields.price <= 0) {
        throwFieldValidationError(
          'price',
          'OUT_OF_RANGE',
          'السعر مطلوب ويجب أن يكون أكبر من صفر لإعلانات البيع',
        );
      }
    } else if (fields.dealType === 'RENTAL') {
      const hasDaily = Boolean(fields.dailyPrice && fields.dailyPrice > 0);
      const hasMonthly = Boolean(fields.monthlyPrice && fields.monthlyPrice > 0);
      if (!hasDaily && !hasMonthly) {
        throwFieldValidationError(
          'dailyPrice',
          'REQUIRED',
          'سعر الإيجار اليومي أو الشهري مطلوب لإعلانات الإيجار',
        );
      }
    }

    if (fields.dealType !== 'WANTED') {
      if (!fields.make || fields.make.trim().length < 2) {
        throwFieldValidationError('make', 'REQUIRED', 'الشركة المصنعة مطلوبة');
      }
      if (!fields.model || fields.model.trim().length < 2) {
        throwFieldValidationError('model', 'REQUIRED', 'الموديل مطلوب');
      }
      if (fields.year === undefined || fields.year === null) {
        throwFieldValidationError('year', 'REQUIRED', 'سنة الصنع مطلوبة');
      }
      if (!fields.condition) {
        throwFieldValidationError('condition', 'REQUIRED', 'حالة المعدة مطلوبة');
      }
    }
  }

  async create(dto: CreateEquipmentListingDto, userId: string) {
    const filterCheck = await this.contentFilter?.assertFieldsAllowed({
      title: dto.title,
      description: dto.description,
      make: dto.make,
      model: dto.model,
      capacity: dto.capacity,
      power: dto.power,
      weight: dto.weight,
      rentalDuration: dto.rentalDuration,
      siteDetails: dto.siteDetails,
      features: dto.features,
    });
    await this.sellerContactGate.assertCanPublish(userId);
    const cleanDto = stripDeprecatedContactFields(dto);
    this.validateEquipmentBusinessRules({
      dealType: cleanDto.dealType,
      price: cleanDto.price,
      dailyPrice: cleanDto.dailyPrice,
      monthlyPrice: cleanDto.monthlyPrice,
      make: cleanDto.make,
      model: cleanDto.model,
      year: cleanDto.year,
      condition: cleanDto.condition,
    });
    assertListingHasImagesForCreate('equipment', cleanDto.images, cleanDto.dealType);
    if (cleanDto.dealType === 'WANTED') {
      cleanDto.price = undefined;
      cleanDto.dailyPrice = undefined;
      cleanDto.monthlyPrice = undefined;
      cleanDto.make = undefined;
      cleanDto.model = undefined;
      cleanDto.year = undefined;
      cleanDto.condition = undefined;
    } else if (cleanDto.dealType === 'SALE') {
      cleanDto.dailyPrice = undefined;
      cleanDto.monthlyPrice = undefined;
      cleanDto.budgetMin = undefined;
      cleanDto.budgetMax = undefined;
      cleanDto.quantity = undefined;
    } else if (cleanDto.dealType === 'RENTAL') {
      cleanDto.price = undefined;
      cleanDto.budgetMin = undefined;
      cleanDto.budgetMax = undefined;
      cleanDto.quantity = undefined;
    }
    
    await this.geoService.validateLocationPair(cleanDto.governorateId, cleanDto.wilayaId);

    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
    const duplicate = await this.prisma.equipmentListing.findFirst({
      where: {
        userId,
        title: cleanDto.title,
        description: cleanDto.description,
        equipmentType: cleanDto.equipmentType as EquipmentType,
        dealType: cleanDto.dealType,
        price: cleanDto.price != null ? new Prisma.Decimal(cleanDto.price) : null,
        deletedAt: null,
        createdAt: { gte: fiveMinutesAgo },
      },
    });
    if (duplicate) {
      throw new ConflictException('تم نشر إعلان مشابه جداً مؤخراً. يرجى الانتظار قليلاً.');
    }

    const item = await this.prisma.$transaction(async (tx) => {
      await this.activeListingsLimitService.assertWithinLimit(userId, tx, 'equipment');
      const createdItem = await tx.equipmentListing.create({
        data: {
          title: cleanDto.title,
          slug: generateSlug(cleanDto.title),
          description: cleanDto.description,
          equipmentType: cleanDto.equipmentType as EquipmentType,
          dealType: cleanDto.dealType,
          make: trimEquipmentMake(cleanDto.make),
          model: cleanDto.model,
          year: cleanDto.year,
          ...(cleanDto.condition !== undefined && { condition: cleanDto.condition }),
          capacity: cleanDto.capacity,
          power: cleanDto.power,
          weight: cleanDto.weight,
          hoursUsed: cleanDto.hoursUsed,
          features: cleanDto.features ?? [],
          price: cleanDto.price != null ? new Prisma.Decimal(cleanDto.price) : null,
          dailyPrice: cleanDto.dailyPrice != null ? new Prisma.Decimal(cleanDto.dailyPrice) : null,
          monthlyPrice: cleanDto.monthlyPrice != null ? new Prisma.Decimal(cleanDto.monthlyPrice) : null,
          currency: cleanDto.currency ?? 'OMR',
          isPriceNegotiable: cleanDto.isPriceNegotiable ?? false,
          withOperator: cleanDto.withOperator ?? false,
          deliveryAvailable: cleanDto.deliveryAvailable ?? false,
          budgetMin: cleanDto.budgetMin != null ? new Prisma.Decimal(cleanDto.budgetMin) : null,
          budgetMax: cleanDto.budgetMax != null ? new Prisma.Decimal(cleanDto.budgetMax) : null,
          rentalDuration: cleanDto.rentalDuration,
          startDate: cleanDto.startDate ? new Date(cleanDto.startDate) : null,
          endDate: cleanDto.endDate ? new Date(cleanDto.endDate) : null,
          quantity: cleanDto.quantity,
          siteDetails: cleanDto.siteDetails,
          governorateId: cleanDto.governorateId,
          wilayaId: cleanDto.wilayaId,
          latitude: cleanDto.latitude,
          longitude: cleanDto.longitude,
          whatsappEnabled: cleanDto.whatsappEnabled ?? false,
          userId,
          ...(cleanDto.images && cleanDto.images.length > 0 && {
            images: {
              create: cleanDto.images.map((url, i) => ({
                url,
                order: i,
                isPrimary: i === 0,
              })),
            },
          }),
        },
        include: {
          user: { select: USER_SELECT },
          images: true,
          governorateRef: true,
          wilayaRef: true,
        },
      });

      await tx.outboxEvent.create({
        data: {
          entityType: ENTITY_TYPES.EQUIPMENT_LISTING,
          entityId: createdItem.id,
          action: 'UPSERT',
        },
      });

      return createdItem;
    });

    if (dto.latitude && dto.longitude) {
      await this.geoService.syncLocation('equipment_listings', item.id, dto.latitude, dto.longitude);
    }

    this.emitListingEvent(LISTING_EVENTS.CREATED, item, undefined, userId);
    if (filterCheck?.flagged) {
      await this.contentFilter?.reportFlaggedContent({
        targetType: ReportTargetType.LISTING,
        targetId: item.id,
        targetModel: 'equipmentListing',
        targetOwnerId: userId,
      });
    }
    return item;
  }

  async findAll(q: QueryEquipmentListingsDto, viewerId?: string) {
    const page = q.page ?? 1;
    const limit = Math.min(q.limit ?? 20, 50);
    const blockedIds = viewerId
      ? (await this.userBlocks?.getBlockedIdsByBlocker(viewerId)) ?? []
      : [];
    const where: Prisma.EquipmentListingWhereInput = { status: 'ACTIVE', deletedAt: null, hiddenByOwnerStatus: false, hiddenByModeration: false };
    if (blockedIds.length > 0) {
      where.AND = [{ userId: { notIn: blockedIds } }];
    }

    // ─── Existing filters ────────────────────────────────────────────────────
    if (q.equipmentType) where.equipmentType = q.equipmentType;
    if (q.dealType) where.dealType = q.dealType;
    if (q.governorateId) where.governorateId = q.governorateId;
    if (q.wilayaId) where.wilayaId = q.wilayaId;
    if (q.userId) where.userId = q.userId;
    if (q.search) {
      where.OR = [
        { title: { contains: q.search, mode: 'insensitive' } },
        { description: { contains: q.search, mode: 'insensitive' } },
      ];
    }
    // TODO: migrate to GIN index or Meilisearch for 50K+ records

    // ─── Rich filters ────────────────────────────────────────────────────────
    if (q.conditions && q.conditions.length > 0) {
      where.condition = { in: q.conditions };
    } else if (q.condition) {
      where.condition = q.condition;
    }

    // make / model: canonicalized make (key or trimmed custom), case-insensitive exact match
    if (q.make) {
      const normalizedMake = trimEquipmentMake(q.make);
      if (normalizedMake) {
        where.make = { equals: normalizedMake, mode: 'insensitive' };
      }
    }
    if (q.model) where.model = { equals: q.model, mode: 'insensitive' };

    // year range
    if (q.yearMin != null || q.yearMax != null) {
      where.year = {
        ...(q.yearMin != null && { gte: q.yearMin }),
        ...(q.yearMax != null && { lte: q.yearMax }),
      };
    }

    // hoursUsed upper bound
    if (q.hoursUsedMax != null) where.hoursUsed = { lte: q.hoursUsedMax };

    // price range — sale listings use `price`, rent listings use `dailyPrice`
    if (q.minPrice != null || q.maxPrice != null) {
      const priceFilter: Prisma.DecimalNullableFilter = {
        ...(q.minPrice != null && { gte: new Prisma.Decimal(q.minPrice) }),
        ...(q.maxPrice != null && { lte: new Prisma.Decimal(q.maxPrice) }),
      };
      if (q.dealType === 'RENTAL') {
        where.dailyPrice = priceFilter;
      } else {
        // Applies to SALE or unspecified dealType
        where.price = priceFilter;
      }
    }

    let orderBy: Prisma.EquipmentListingOrderByWithRelationInput = { createdAt: 'desc' };
    if (q.sortBy === 'price_asc') {
      orderBy = q.dealType === 'RENTAL' ? { dailyPrice: 'asc' } : { price: 'asc' };
    } else if (q.sortBy === 'price_desc') {
      orderBy = q.dealType === 'RENTAL' ? { dailyPrice: 'desc' } : { price: 'desc' };
    } else if (q.sortBy === 'year_desc') {
      orderBy = { year: 'desc' };
    } else if (q.sortBy === 'views_desc') {
      orderBy = { viewCount: 'desc' };
    }

    const [items, total] = await this.prisma.$transaction([
      this.prisma.equipmentListing.findMany({
        where, orderBy, skip: (page - 1) * limit, take: limit,
        include: {
          user: { select: USER_SELECT },
          ...LIST_FIRST_IMAGE_AND_COUNT_INCLUDE,
          governorateRef: true,
          wilayaRef: true,
        },
      }),
      this.prisma.equipmentListing.count({ where }),
    ]);
    return {
      items: items.map((item) => stripModerationFields(item as unknown as Record<string, unknown>)),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async findOne(id: string, viewer?: VisibilityViewer | string | null, ip?: string) {
    const item = await this.prisma.equipmentListing.findUnique({
      where: { id },
      include: {
        user: { select: USER_SELECT },
        images: { orderBy: { order: 'asc' } },
        governorateRef: true,
        wilayaRef: true,
      },
    });
    if (!item || item.deletedAt) throw new NotFoundException('الإعلان غير موجود');
    assertPublicOrOwner('equipmentListing', item, item.userId, viewer, 'الإعلان غير موجود');

    const viewerId = typeof viewer === 'string' ? viewer : viewer?.sub;
    this.viewCounterService.recordView({
      listingId: item.id,
      ownerId: item.userId,
      status: item.status,
      hiddenByOwnerStatus: item.hiddenByOwnerStatus,
      deletedAt: item.deletedAt,
      viewerId,
      viewerIp: ip,
    }).catch(() => {});

    return stripModerationFieldsIfPublic(item as unknown as Record<string, unknown>, item.userId, viewer);
  }

  async findBySlug(slug: string, viewer?: VisibilityViewer | string | null, ip?: string) {
    const item = await this.prisma.equipmentListing.findUnique({
      where: { slug },
      include: {
        user: { select: USER_SELECT },
        images: { orderBy: { order: 'asc' } },
        governorateRef: true,
        wilayaRef: true,
      },
    });
    if (!item || item.deletedAt) throw new NotFoundException('الإعلان غير موجود');
    assertPublicOrOwner('equipmentListing', item, item.userId, viewer, 'الإعلان غير موجود');

    const viewerId = typeof viewer === 'string' ? viewer : viewer?.sub;
    this.viewCounterService.recordView({
      listingId: item.id,
      ownerId: item.userId,
      status: item.status,
      hiddenByOwnerStatus: item.hiddenByOwnerStatus,
      deletedAt: item.deletedAt,
      viewerId,
      viewerIp: ip,
    }).catch(() => {});

    return stripModerationFieldsIfPublic(item as unknown as Record<string, unknown>, item.userId, viewer);
  }

  async findSimilar(id: string, limit = 8, viewer?: VisibilityViewer | string | null) {
    return executeSimilarListingsQuery({
      model: 'equipmentListing',
      delegate: this.prisma.equipmentListing,
      id,
      limit,
      viewer,
      notFoundMessage: 'الإعلان غير موجود',
      ownerField: 'userId',
      originalSelect: {
        id: true,
        status: true,
        userId: true,
        hiddenByOwnerStatus: true,
        hiddenByModeration: true,
        deletedAt: true,
        equipmentType: true,
        dealType: true,
        make: true,
        year: true,
        price: true,
        dailyPrice: true,
      },
      buildSearch: (original) => {
        const isWanted = original.dealType === 'WANTED';
        const isRent = original.dealType === 'RENTAL';
        const priceField = isRent ? 'dailyPrice' : 'price';
        const reference = isRent ? original.dailyPrice : original.price;
        const priceWindow = buildSimilarPriceWindow(priceField, reference, !isWanted);

        const narrowWhere: Record<string, any> = {};
        const broaderWhere: Record<string, any> = {};

        if (!isWanted) {
          if (original.make) {
            narrowWhere.make = { equals: original.make, mode: 'insensitive' };
            broaderWhere.make = { equals: original.make, mode: 'insensitive' };
          }
          if (original.year != null) {
            narrowWhere.year = { gte: original.year - 3, lte: original.year + 3 };
          }
          Object.assign(narrowWhere, priceWindow);
        }

        return {
          baseWhere: {
            status: 'ACTIVE',
            deletedAt: null,
            hiddenByOwnerStatus: false,
            hiddenByModeration: false,
            equipmentType: original.equipmentType,
            dealType: original.dealType,
          },
          narrowWhere,
          broaderWhere: Object.keys(broaderWhere).length > 0 ? broaderWhere : undefined,
          referencePrice: isWanted ? null : reference,
          priceOf: (row) => (isRent ? row.dailyPrice : row.price),
          query: {
            include: {
              user: { select: USER_SELECT },
              ...LIST_FIRST_IMAGE_AND_COUNT_INCLUDE,
              governorateRef: true,
              wilayaRef: true,
            },
          },
        };
      },
    });
  }

  async my(userId: string, page = 1, limit = 20) {
    limit = Math.min(limit, 50);
    const skip = (page - 1) * limit;
    const where: Prisma.EquipmentListingWhereInput = { userId, deletedAt: null };

    const [items, total] = await Promise.all([
      this.prisma.equipmentListing.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          ...LIST_FIRST_IMAGE_AND_COUNT_INCLUDE,
          governorateRef: true,
          wilayaRef: true,
        },
      }),
      this.prisma.equipmentListing.count({ where }),
    ]);

    return { items, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }

  async update(id: string, userId: string, dto: UpdateEquipmentListingDto) {
    const filterCheck = await this.contentFilter?.assertFieldsAllowed({
      title: dto.title,
      description: dto.description,
      make: dto.make,
      model: dto.model,
      capacity: dto.capacity,
      power: dto.power,
      weight: dto.weight,
      rentalDuration: dto.rentalDuration,
      siteDetails: dto.siteDetails,
      features: dto.features,
    });
    const item = await this.prisma.equipmentListing.findUnique({ where: { id } });
    if (!item || item.deletedAt) throw new NotFoundException('الإعلان غير موجود');
    if (item.userId !== userId) throw new ForbiddenException('لا يمكنك تعديل إعلان غيرك');

    // Fail fast on a stale client; the version-guarded UPDATE below still protects against races.
    if (dto.version != null && dto.version !== item.version) {
      throw new ConflictException('تم تعديل الإعلان من قبل مستخدم آخر أو أن النسخة غير متطابقة.');
    }

    const cleanDto = stripDeprecatedContactFields(dto);

    if (cleanDto.governorateId || cleanDto.wilayaId) {
      const targetGov = cleanDto.governorateId ?? item.governorateId;
      const targetWilaya = cleanDto.wilayaId ?? item.wilayaId;
      if (targetGov && targetWilaya) {
        await this.geoService.validateLocationPair(targetGov, targetWilaya);
      }
    }

    const effectiveDealType = dto.dealType ?? item.dealType;

    // Status state machine validation
    const statusChanged = Boolean(dto.status && dto.status !== item.status);
    if (statusChanged && dto.status) {
      const allowed = ALLOWED_TRANSITIONS[item.status] ?? [];
      if (!allowed.includes(dto.status)) {
        throw new BadRequestException(
          `INVALID_STATUS_TRANSITION: ${item.status} → ${dto.status}`,
        );
      }

      if (effectiveDealType === 'WANTED' && (dto.status === 'SOLD' || dto.status === 'RENTED')) {
        throw new BadRequestException(
          `INVALID_STATUS_TRANSITION: WANTED listings may only transition between ACTIVE and ARCHIVED`,
        );
      }
      if (dto.status === 'SOLD' && effectiveDealType !== 'SALE') {
        throw new BadRequestException(
          `INVALID_STATUS_TRANSITION: ${dto.status} is only allowed for SALE`,
        );
      }
      if (dto.status === 'RENTED' && effectiveDealType !== 'RENTAL') {
        throw new BadRequestException(
          `INVALID_STATUS_TRANSITION: ${dto.status} is only allowed for RENTAL`,
        );
      }

      // Gate: re-activating a listing requires seller to have a profile phone
      if (dto.status === 'ACTIVE') {
        await this.sellerContactGate.assertCanPublish(userId);
      }
    }

    const effectivePrice =
      dto.price !== undefined
        ? dto.price
        : item.price != null
          ? Number(item.price)
          : null;
    const effectiveDailyPrice =
      dto.dailyPrice !== undefined
        ? dto.dailyPrice
        : item.dailyPrice != null
          ? Number(item.dailyPrice)
          : null;
    const effectiveMonthlyPrice =
      dto.monthlyPrice !== undefined
        ? dto.monthlyPrice
        : item.monthlyPrice != null
          ? Number(item.monthlyPrice)
          : null;
    const effectiveMake = dto.make !== undefined ? dto.make : item.make;
    const effectiveModel = dto.model !== undefined ? dto.model : item.model;
    const effectiveYear = dto.year !== undefined ? dto.year : item.year;
    const effectiveCondition = dto.condition !== undefined ? dto.condition : item.condition;

    this.validateEquipmentBusinessRules({
      dealType: effectiveDealType,
      price: effectivePrice,
      dailyPrice: effectiveDailyPrice,
      monthlyPrice: effectiveMonthlyPrice,
      make: effectiveMake,
      model: effectiveModel,
      year: effectiveYear,
      condition: effectiveCondition,
    });

    const data: Record<string, unknown> = {};
    
    if (effectiveDealType === 'WANTED') {
      dto.price = undefined; dto.dailyPrice = undefined; dto.monthlyPrice = undefined;
      dto.make = undefined; dto.model = undefined; dto.year = undefined; dto.condition = undefined;
      data.price = null; data.dailyPrice = null; data.monthlyPrice = null;
      data.make = null; data.model = null; data.year = null; data.condition = null;
    } else if (effectiveDealType === 'SALE') {
      dto.dailyPrice = undefined; dto.monthlyPrice = undefined;
      dto.budgetMin = undefined; dto.budgetMax = undefined; dto.quantity = undefined;
      data.dailyPrice = null; data.monthlyPrice = null;
      data.budgetMin = null; data.budgetMax = null; data.quantity = null;
    } else if (effectiveDealType === 'RENTAL') {
      dto.price = undefined; dto.budgetMin = undefined; dto.budgetMax = undefined; dto.quantity = undefined;
      data.price = null; data.budgetMin = null; data.budgetMax = null; data.quantity = null;
    }

    if (dto.title !== undefined) data.title = dto.title;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.equipmentType !== undefined) data.equipmentType = dto.equipmentType as EquipmentType;
    if (dto.dealType !== undefined) data.dealType = dto.dealType;
    if (dto.make !== undefined) data.make = trimEquipmentMake(dto.make) ?? null;
    if (dto.model !== undefined) data.model = dto.model;
    if (dto.year !== undefined) data.year = dto.year;
    if (dto.condition !== undefined) data.condition = dto.condition;
    if (dto.capacity !== undefined) data.capacity = dto.capacity;
    if (dto.power !== undefined) data.power = dto.power;
    if (dto.weight !== undefined) data.weight = dto.weight;
    if (dto.hoursUsed !== undefined) data.hoursUsed = dto.hoursUsed;
    if (dto.features !== undefined) data.features = dto.features;
    if (dto.price !== undefined) data.price = new Prisma.Decimal(dto.price);
    if (dto.dailyPrice !== undefined) data.dailyPrice = new Prisma.Decimal(dto.dailyPrice);
    if (dto.monthlyPrice !== undefined) data.monthlyPrice = new Prisma.Decimal(dto.monthlyPrice);
    if (dto.currency !== undefined) data.currency = dto.currency;
    if (dto.isPriceNegotiable !== undefined) data.isPriceNegotiable = dto.isPriceNegotiable;
    if (dto.withOperator !== undefined) data.withOperator = dto.withOperator;
    if (dto.deliveryAvailable !== undefined) data.deliveryAvailable = dto.deliveryAvailable;
    if (dto.budgetMin !== undefined) data.budgetMin = dto.budgetMin != null ? new Prisma.Decimal(dto.budgetMin) : null;
    if (dto.budgetMax !== undefined) data.budgetMax = dto.budgetMax != null ? new Prisma.Decimal(dto.budgetMax) : null;
    if (dto.rentalDuration !== undefined) data.rentalDuration = dto.rentalDuration;
    if (dto.startDate !== undefined) data.startDate = dto.startDate ? new Date(dto.startDate) : null;
    if (dto.endDate !== undefined) data.endDate = dto.endDate ? new Date(dto.endDate) : null;
    if (dto.quantity !== undefined) data.quantity = dto.quantity;
    if (dto.siteDetails !== undefined) data.siteDetails = dto.siteDetails;
    if (dto.governorateId !== undefined) data.governorateId = dto.governorateId;
    if (dto.wilayaId !== undefined) data.wilayaId = dto.wilayaId;
    if (dto.latitude !== undefined) data.latitude = dto.latitude;
    if (dto.longitude !== undefined) data.longitude = dto.longitude;
    if (dto.whatsappEnabled !== undefined) data.whatsappEnabled = dto.whatsappEnabled;
    if (dto.status !== undefined) data.status = dto.status;

    // Optimistic concurrency: increment version on every update
    data.version = { increment: 1 };

    let updated;
    try {
      updated = await this.prisma.$transaction(async (tx) => {
        if (dto.dealType !== undefined || dto.status !== undefined) {
          await lockListingRow(tx, 'equipment', id);
          const locked = await tx.equipmentListing.findUnique({
            where: { id },
            select: { status: true, dealType: true },
          });
          if (!locked) {
            throw new NotFoundException('إعلان المعدة غير موجود');
          }
          const effectiveLockedStatus = dto.status ?? locked.status;
          const effectiveLockedDealType = dto.dealType ?? locked.dealType;
          const lockedStatusChanged = dto.status !== undefined && dto.status !== locked.status;
          if (effectiveLockedStatus === 'ACTIVE' && !areImagesOptional('equipment', effectiveLockedDealType)) {
            const imageCount = await tx.equipmentListingImage.count({ where: { equipmentListingId: id } });
            assertListingHasImagesForActive('equipment', imageCount, effectiveLockedDealType);
          }
          if (lockedStatusChanged && dto.status === 'ACTIVE') {
            await this.activeListingsLimitService.assertWithinLimit(userId, tx, 'equipment');
          }
        }

        const guardVersion =
          dto.version != null ? dto.version : (dto.status !== undefined ? item.version : undefined);
        const whereClause: Prisma.EquipmentListingWhereUniqueInput =
          guardVersion != null ? { id, version: guardVersion } : { id };

        const res = await tx.equipmentListing.update({
          where: whereClause,
          data,
          include: {
            user: { select: USER_SELECT },
            images: { orderBy: { order: 'asc' } },
            governorateRef: true,
            wilayaRef: true,
          },
        });

        if (statusChanged) {
          await tx.equipmentListingStatusLog.create({
            data: {
              equipmentListingId: id,
              fromStatus: item.status,
              toStatus: dto.status!,
              changedBy: userId,
            },
          });
        }

        await tx.outboxEvent.create({
          data: {
            entityType: ENTITY_TYPES.EQUIPMENT_LISTING,
            entityId: res.id,
            action: 'UPSERT',
          },
        });

        return res;
      });
    } catch (e: any) {
      if (e?.code === 'P2025' || (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025')) {
        throw new ConflictException('تم تعديل الإعلان من قبل مستخدم آخر أو أن النسخة غير متطابقة.');
      }
      throw e;
    }

    if (dto.latitude !== undefined && dto.longitude !== undefined) {
      if (dto.latitude && dto.longitude) {
        await this.geoService.syncLocation('equipment_listings', updated.id, dto.latitude, dto.longitude);
      } else if (dto.latitude === null || dto.longitude === null) {
        await this.geoService.clearLocation('equipment_listings', updated.id);
      }
    }

    this.emitListingEvent(LISTING_EVENTS.UPDATED, updated, undefined, userId);
    if (statusChanged) {
      this.emitListingEvent(LISTING_EVENTS.STATUS_CHANGED, updated, updated.status, userId);
    }
    if (filterCheck?.flagged) {
      await this.contentFilter?.reportFlaggedContent({
        targetType: ReportTargetType.LISTING,
        targetId: updated.id,
        targetModel: 'equipmentListing',
        targetOwnerId: userId,
      });
    }
    return updated;
  }

  async remove(id: string, userId: string) {
    const item = await this.prisma.equipmentListing.findUnique({ where: { id } });
    if (!item || item.deletedAt) throw new NotFoundException('الإعلان غير موجود');
    if (item.userId !== userId) throw new ForbiddenException('لا يمكنك حذف إعلان غيرك');
    await this.prisma.$transaction(async (tx) => {
      await tx.equipmentListing.update({
        where: { id },
        data: {
          deletedAt: new Date(),
          version: { increment: 1 },
        },
      });
      await tx.outboxEvent.create({
        data: {
          entityType: ENTITY_TYPES.EQUIPMENT_LISTING,
          entityId: id,
          action: 'DELETE',
        },
      });
    });

    // Clean up orphaned conversations & favorites
    await this.prisma.cleanupPolymorphicOrphans('EQUIPMENT_LISTING', id);

    this.emitListingEvent(LISTING_EVENTS.DELETED, item, undefined, userId);

    return { deleted: true };
  }

  async addImages(id: string, userId: string, urls: string[]) {
    const item = await this.prisma.equipmentListing.findUnique({ where: { id } });
    if (!item || item.deletedAt) throw new NotFoundException('الإعلان غير موجود');
    if (item.userId !== userId) throw new ForbiddenException('لا يمكنك تعديل إعلان غيرك');

    const count = await this.prisma.equipmentListingImage.count({ where: { equipmentListingId: id } });
    if (count + urls.length > MAX_IMAGES_PER_LISTING) {
      throwFieldValidationError(
        'images',
        'OUT_OF_RANGE',
        `الحد الأقصى ${MAX_IMAGES_PER_LISTING} صور لكل إعلان — لديك ${count} حالياً`,
      );
    }

    const max = await this.prisma.equipmentListingImage.aggregate({ where: { equipmentListingId: id }, _max: { order: true } });
    let order = (max._max.order ?? -1) + 1;
    
    try {
      const queries = urls.map((url, i) =>
        this.prisma.equipmentListingImage.create({
          data: { url, order: order + i, isPrimary: count === 0 && i === 0, equipmentListingId: id },
        })
      );
      const images = await this.prisma.$transaction(queries);
      return images;
    } catch (error) {
      throw new InternalServerErrorException('فشل في حفظ الصور');
    }
  }

  async removeImage(imageId: string, userId: string) {
    const initial = await this.prisma.equipmentListingImage.findUnique({
      where: { id: imageId },
      select: { id: true, equipmentListingId: true },
    });
    if (!initial) throw new NotFoundException('الصورة غير موجودة');

    await this.prisma.$transaction(async (tx) => {
      await lockListingRow(tx, 'equipment', initial.equipmentListingId);

      const img = await tx.equipmentListingImage.findUnique({
        where: { id: imageId },
        include: { equipmentListing: true },
      });
      if (!img || img.equipmentListing.deletedAt != null) throw new NotFoundException('الصورة غير موجودة');
      if (img.equipmentListing.userId !== userId) throw new ForbiddenException('لا يمكنك حذف صورة غيرك');

      if (img.equipmentListing.status === 'ACTIVE' && !areImagesOptional('equipment', img.equipmentListing.dealType)) {
        const count = await tx.equipmentListingImage.count({
          where: { equipmentListingId: img.equipmentListingId },
        });
        assertCanDeleteActiveImage('equipment', img.equipmentListing.status, count, img.equipmentListing.dealType);
      }

      await tx.equipmentListingImage.delete({ where: { id: imageId } });

      if (img.isPrimary) {
        const nextImage = await tx.equipmentListingImage.findFirst({
          where: { equipmentListingId: img.equipmentListingId },
          orderBy: { order: 'asc' },
        });
        if (nextImage) {
          await tx.equipmentListingImage.update({
            where: { id: nextImage.id },
            data: { isPrimary: true },
          });
        }
      }
    });

    return { deleted: true };
  }

  // ════════════════════════════════════════════
  // Observability & Owner Stats
  // ════════════════════════════════════════════

  async getStatusHistory(listingId: string, userId: string) {
    const listing = await this.prisma.equipmentListing.findUnique({ where: { id: listingId } });
    if (!listing || listing.deletedAt) throw new NotFoundException('الإعلان غير موجود');
    if (listing.userId !== userId) throw new ForbiddenException('غير مصرح');

    return this.prisma.equipmentListingStatusLog.findMany({
      where: { equipmentListingId: listingId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getStats(listingId: string, userId: string) {
    const listing = await this.prisma.equipmentListing.findUnique({ where: { id: listingId } });
    if (!listing || listing.deletedAt) throw new NotFoundException('الإعلان غير موجود');
    if (listing.userId !== userId) throw new ForbiddenException('غير مصرح');

    const [favoritesCount, conversationsCount, statusHistory] = await Promise.all([
      this.prisma.favorite.count({
        where: {
          entityType: ENTITY_TYPES.EQUIPMENT_LISTING,
          entityId: listingId,
        },
      }),
      this.prisma.conversation.count({
        where: {
          entityType: ENTITY_TYPES.EQUIPMENT_LISTING,
          entityId: listingId,
        },
      }),
      this.prisma.equipmentListingStatusLog.findMany({
        where: { equipmentListingId: listingId },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return {
      viewCount: listing.viewCount,
      favoritesCount,
      conversationsCount,
      status: listing.status,
      createdAt: listing.createdAt,
      statusHistory,
    };
  }

  private emitListingEvent(event: string, item: any, status?: string, actorId?: string) {
    try {
      const payload: ListingEventPayload = {
        entityType: ENTITY_TYPES.EQUIPMENT_LISTING,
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
