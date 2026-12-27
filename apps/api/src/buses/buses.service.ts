import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Logger,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { assertBusContractAllowed, assertSectionDealType, MAX_IMAGES_BY_SECTION } from '../common/options';
import { throwFieldValidationError } from '../common/validation/field-error.helper';
import { assertListingHasImagesForActive, lockListingRow } from '../common/validation/listing-images.guard';
import { LISTING_EVENTS, ListingEventPayload } from '../common/events/listing.events';
import { ListingType, Prisma, ReportTargetType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

import { BusMaker, busMakerNamed, namesOfBusMaker } from './bus-makers';
import { CreateBusListingDto } from './dto/create-bus-listing.dto';
import { UpdateBusListingDto } from './dto/update-bus-listing.dto';
import { QueryBusListingsDto } from './dto/query-bus-listings.dto';
import { generateSlug, IMAGE_COUNT_INCLUDE, LIST_FIRST_IMAGE_AND_COUNT_INCLUDE, USER_SELECT } from '../common/utils/entity.utils';
import { USER_SELECT_LISTING_PUBLIC } from '../common/constants/user-select.constant';
import { assertEntityVisible } from '../listings/listing-visibility';
import {
  hideOwnerOnlyFields,
  isOwnerOrStaff,
  stripModerationFields,
  stripModerationFieldsIfPublic,
  viewerIdOf,
  VisibilityViewer,
} from '../common/public-visibility';
import {
  buildSimilarPriceWindow,
  executeSimilarListingsQuery,
} from '../common/utils/similar-listings.util';
import { SellerContactGate } from '../common/services/seller-contact-gate.service';
import { ActiveListingsLimitService } from '../common/services/active-listings-limit.service';
import { UserBlocksService } from '../moderation/user-blocks.service';
import { ContentFilterService } from '../moderation/content-filter.service';
import { stripDeprecatedContactFields } from '../common/utils/contact.utils';
import { toDecimal } from '../common/utils/decimal.util';
import {
  BUS_PRICES,
  priceFilter,
  priceSortGroups,
  readGroupsInTurn,
  SortedGroup,
} from '../common/utils/list-price.util';

const LIST_CACHE_TTL = 300;   // 5 min
const DETAIL_CACHE_TTL = 600; // 10 min

/** Asks for the buses whose maker is not in the catalog. */
const OTHER_MAKERS = 'other';

const namedAs = (names: string[]): Prisma.BusListingWhereInput => ({ make: { in: names, mode: 'insensitive' } });
const madeBy = (maker: BusMaker): Prisma.BusListingWhereInput => ({
  OR: [{ manufacturerId: maker.id }, namedAs(namesOfBusMaker(maker))],
});

/**
 * DEFENSIVE ONLY. BusListing no longer has contactPhone/whatsapp columns (dropped in PR-6), so new
 * records never contain them. This strip stays because Redis may still hold detail records cached
 * (DETAIL_CACHE_TTL = 10 min) by a pre-migration deploy; it can be deleted once that window has
 * passed. Contact details come only from GET /contact/BUS_LISTING/:id (owner account phone).
 */
const NEVER_EXPOSED_FIELDS = ['contactPhone', 'whatsapp'] as const;

/** Commercial contract data: visible to any signed-in viewer, hidden from visitors. */
const MEMBERS_ONLY_FIELDS = [
  'contractClient',
  'contractMonthly',
  'contractDuration',
  'contractExpiry',
] as const;

/** Shallow copy without contactPhone/whatsapp (applies to EVERY viewer). */
export function stripNeverExposedFields<T extends Record<string, any>>(bus: T): T {
  const copy: Record<string, any> = { ...bus };
  for (const f of NEVER_EXPOSED_FIELDS) delete copy[f];
  return copy as T;
}

/** What a signed-in reader who is neither the owner nor staff gets. */
function asMemberReads<T extends Record<string, any>>(bus: T): T {
  return hideOwnerOnlyFields(stripNeverExposedFields(bus));
}

/** What visitors, lists and similar cards get: no owner-only and no contract data. */
export function stripMembersOnlyFields<T extends Record<string, any>>(bus: T): T {
  const copy: Record<string, any> = asMemberReads(bus);
  for (const f of MEMBERS_ONLY_FIELDS) delete copy[f];
  return copy as T;
}

import { GeoService } from '../locations/geo.service';
import { SearchService } from '../search/search.service';
import { columnsTextWhere, sectionTextWhere } from '../search/search-text';
import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { countsAsView } from '../common/utils/view-count.helper';
import {
  assertOwnerCanEdit,
  assertOwnerCanSetDealType,
  assertOwnerTransition,
} from '../common/listing-status/owner-status-policy';

@Injectable()
export class BusesService {
  private readonly logger = new Logger(BusesService.name);

  constructor(
    private readonly geoService: GeoService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly eventEmitter: EventEmitter2,
    private readonly sellerContactGate: SellerContactGate,
    private readonly activeListingsLimitService: ActiveListingsLimitService,
    @Optional() private readonly userBlocks?: UserBlocksService,
    @Optional() private readonly contentFilter?: ContentFilterService,
    @Optional() private readonly search?: SearchService,
  ) {}

  async getManufacturers() {
    return this.prisma.busManufacturer.findMany({
      orderBy: { name: 'asc' },
      select: { id: true, name: true, nameAr: true, country: true },
    });
  }

  async getModelsByManufacturer(manufacturerId: string) {
    return this.prisma.busModel.findMany({
      where: { manufacturerId },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, nameAr: true, busType: true, capacity: true },
    });
  }



  private validateBusBusinessRules(fields: {
    dealType: string;
    hasContract: boolean;
    price?: number | null;
    dailyPrice?: number | null;
    monthlyPrice?: number | null;
    condition?: string | null;
    mileage?: number | null;
    contractType?: string | null;
    contractClient?: string | null;
    contractMonthly?: number | null;
    contractDuration?: number | string | null;
  }): void {
    assertSectionDealType('buses', fields.dealType);
    assertBusContractAllowed(fields.dealType, fields.hasContract);

    if (fields.dealType === 'SALE') {
      if (!fields.price || fields.price <= 0) {
        throwFieldValidationError(
          'price',
          'OUT_OF_RANGE',
          'السعر مطلوب ويجب أن يكون أكبر من صفر لإعلانات البيع',
        );
      }
      if (!fields.condition) {
        throwFieldValidationError('condition', 'REQUIRED', 'حالة الباص مطلوبة لإعلانات البيع');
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

    if (fields.condition !== 'NEW') {
      if (fields.mileage === undefined || fields.mileage === null) {
        throwFieldValidationError('mileage', 'REQUIRED', 'الممشى مطلوب للباصات غير الجديدة');
      }
    }

    if (fields.hasContract) {
      if (!fields.contractType) {
        throwFieldValidationError(
          'contractType',
          'REQUIRED',
          'نوع العقد مطلوب عند اختيار بيع مع عقد تشغيل',
        );
      }
      if (!fields.contractClient || fields.contractClient.trim().length === 0) {
        throwFieldValidationError(
          'contractClient',
          'REQUIRED',
          'جهة العقد مطلوبة عند اختيار بيع مع عقد تشغيل',
        );
      }
      if (!fields.contractMonthly || fields.contractMonthly <= 0) {
        throwFieldValidationError(
          'contractMonthly',
          'REQUIRED',
          'القيمة الشهرية للعقد مطلوبة عند اختيار بيع مع عقد تشغيل',
        );
      }
      if (
        fields.contractDuration === undefined ||
        fields.contractDuration === null ||
        String(fields.contractDuration).trim().length === 0 ||
        (typeof fields.contractDuration === 'number' && fields.contractDuration <= 0)
      ) {
        throwFieldValidationError(
          'contractDuration',
          'REQUIRED',
          'المدة المتبقية للعقد مطلوبة عند اختيار بيع مع عقد تشغيل',
        );
      }
    }
  }

  /** The maker and the model picked from the bus catalog must be in it. */
  private async assertCatalogIds(bus: { manufacturerId?: string | null; modelId?: string | null }): Promise<void> {
    const { manufacturerId, modelId } = bus;
    if (manufacturerId != null && (await this.prisma.busManufacturer.count({ where: { id: manufacturerId } })) === 0) {
      throwFieldValidationError('manufacturerId', 'INVALID_CHOICE', 'الشركة المصنعة غير صالحة');
    }
    if (modelId != null && (await this.prisma.busModel.count({ where: { id: modelId } })) === 0) {
      throwFieldValidationError('modelId', 'INVALID_CHOICE', 'موديل الباص غير صالح');
    }
  }

  async create(dto: CreateBusListingDto, userId: string) {
    const filterCheck = await this.contentFilter?.assertFieldsAllowed({
      title: dto.title,
      description: dto.description,
      make: dto.make,
      model: dto.model,
      plateNumber: dto.plateNumber,
      contractClient: dto.contractClient,
      features: dto.features,
    });
    await this.sellerContactGate.assertCanPublish(userId);
    const cleanDto = stripDeprecatedContactFields(dto);
    this.validateBusBusinessRules({
      dealType: cleanDto.dealType,
      hasContract: cleanDto.hasContract ?? false,
      price: cleanDto.price,
      dailyPrice: cleanDto.dailyPrice,
      monthlyPrice: cleanDto.monthlyPrice,
      condition: cleanDto.condition,
      mileage: cleanDto.mileage,
      contractType: cleanDto.contractType,
      contractClient: cleanDto.contractClient,
      contractMonthly: cleanDto.contractMonthly,
      contractDuration: cleanDto.contractDuration,
    });
    if (!cleanDto.images || cleanDto.images.length === 0) {
      throwFieldValidationError('images', 'REQUIRED', 'يجب إضافة صورة واحدة على الأقل');
    }
    if (cleanDto.images.length > MAX_IMAGES_BY_SECTION.buses) {
      throwFieldValidationError(
        'images',
        'OUT_OF_RANGE',
        `لا يمكن تجاوز ${MAX_IMAGES_BY_SECTION.buses} صور`,
      );
    }
    await this.geoService.validateLocationPair(cleanDto.governorateId, cleanDto.wilayaId);

    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
    const duplicate = await this.prisma.busListing.findFirst({
      where: {
        userId,
        title: cleanDto.title,
        description: cleanDto.description,
        dealType: cleanDto.dealType,
        price: cleanDto.price != null ? new Prisma.Decimal(cleanDto.price) : null,
        deletedAt: null,
        createdAt: { gte: fiveMinutesAgo },
      },
    });
    if (duplicate) {
      throw new ConflictException('تم نشر إعلان مشابه جداً مؤخراً. يرجى الانتظار قليلاً.');
    }

    await this.assertCatalogIds(cleanDto);
    const slug = generateSlug(cleanDto.title);

    const bus = await this.prisma.$transaction(async (tx) => {
      await this.activeListingsLimitService.assertWithinLimit(userId, tx, 'buses');
      const createdBus = await tx.busListing.create({
        data: {
          title: cleanDto.title,
          slug,
          description: cleanDto.description,
          dealType: cleanDto.dealType,
          hasContract: cleanDto.hasContract ?? false,
          busType: cleanDto.busType,
          make: cleanDto.make,
          model: cleanDto.model,
          manufacturerId: cleanDto.manufacturerId,
          modelId: cleanDto.modelId,
          year: cleanDto.year,
          capacity: cleanDto.capacity,
          mileage: cleanDto.mileage,
          fuelType: cleanDto.fuelType,
          transmission: cleanDto.transmission,
          ...(cleanDto.condition !== undefined && { condition: cleanDto.condition }),
          features: cleanDto.features ?? [],
          plateNumber: cleanDto.plateNumber,
          price: cleanDto.price != null ? new Prisma.Decimal(cleanDto.price) : null,
          currency: cleanDto.currency ?? 'OMR',
          isPriceNegotiable: cleanDto.isPriceNegotiable ?? false,
          contractType: cleanDto.contractType,
          contractClient: cleanDto.contractClient,
          contractMonthly: cleanDto.contractMonthly != null ? new Prisma.Decimal(cleanDto.contractMonthly) : null,
          contractDuration: cleanDto.contractDuration,
          contractExpiry: cleanDto.contractExpiry ? new Date(cleanDto.contractExpiry) : null,
          dailyPrice: cleanDto.dailyPrice != null ? new Prisma.Decimal(cleanDto.dailyPrice) : null,
          monthlyPrice: cleanDto.monthlyPrice != null ? new Prisma.Decimal(cleanDto.monthlyPrice) : null,
          withDriver: cleanDto.withDriver ?? false,
          governorateId: cleanDto.governorateId,
          wilayaId: cleanDto.wilayaId,
          latitude: cleanDto.latitude,
          longitude: cleanDto.longitude,
          whatsappEnabled: cleanDto.whatsappEnabled ?? false,
          userId,
          images: {
            create: cleanDto.images.map((url, i) => ({
              url,
              order: i,
              isPrimary: i === 0,
            })),
          },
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
          entityType: ENTITY_TYPES.BUS_LISTING,
          entityId: createdBus.id,
          action: 'UPSERT',
        },
      });

      return createdBus;
    });

    await this.invalidateCache();


    this.emitListingEvent(LISTING_EVENTS.CREATED, bus, undefined, userId);

    if (filterCheck?.flagged) {
      await this.contentFilter?.reportFlaggedContent({
        targetType: ReportTargetType.LISTING,
        targetId: bus.id,
        targetModel: 'busListing',
        targetOwnerId: userId,
      });
    }

    return bus;
  }


  private cacheKey(suffix: string) { return `busListing:${suffix}`; }

  private async invalidateCache(id?: string) {
    await this.redis.delPattern('busListing:list:*');
    await this.redis.delPattern('busListing:similar:*');
    if (id) {
      await this.redis.del(this.cacheKey(`detail:${id}`));
      // RedisService.del takes ONE literal key; slug keys are keyed by slug (unknown here),
      // so use the SCAN-based delPattern instead of the old no-op `del('...slug:*')`.
      await this.redis.delPattern(this.cacheKey('slug:*'));
    }
  }

  async findAll(query: QueryBusListingsDto, viewerId?: string) {
    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 20, 50);
    const skip = (page - 1) * limit;

    const blockedIds = viewerId
      ? (await this.userBlocks?.getBlockedIdsByBlocker(viewerId)) ?? []
      : [];

    const text = query.search?.trim();
    // A text is matched by the search index, which follows a new listing by a second or two:
    // a cached answer would keep the listing out for the life of the cache.
    const isCacheable = blockedIds.length === 0 && !text;
    const queryHash = Buffer.from(JSON.stringify(query)).toString('base64url');
    const cKey = this.cacheKey(`list:${queryHash}`);
    if (isCacheable) {
      const cached = await this.redis.get<any>(cKey);
      if (cached) return cached;
    }

    const where: Prisma.BusListingWhereInput = { status: 'ACTIVE', deletedAt: null, hiddenByOwnerStatus: false, hiddenByModeration: false };
    const andConditions: Prisma.BusListingWhereInput[] = [];
    if (blockedIds.length > 0) {
      andConditions.push({ userId: { notIn: blockedIds } });
    }

    if (text) andConditions.push(await this.textWhere(text));
    if (query.make) andConditions.push(await this.makeWhere(query.make));
    if (query.dealType) assertSectionDealType('buses', query.dealType);
    const price = priceFilter(BUS_PRICES, {
      dealType: query.dealType,
      min: query.minPrice || query.priceMin,
      max: query.maxPrice || query.priceMax,
    });
    andConditions.push(...price.where);
    if (price.dealType) where.dealType = price.dealType;
    if (query.hasContract !== undefined) where.hasContract = query.hasContract;
    if (query.busType) where.busType = query.busType;
    if (query.governorateId) where.governorateId = query.governorateId;
    if (query.wilayaId) where.wilayaId = query.wilayaId;
    if (query.userId) where.userId = query.userId;
    if (query.isPremium !== undefined) where.isPremium = query.isPremium;

    if (andConditions.length > 0) {
      where.AND = andConditions;
    }

    const minCapacity = query.minCapacity || query.capacityMin;
    const maxCapacity = query.maxCapacity || query.capacityMax;
    if (minCapacity || maxCapacity) {
      where.capacity = {};
      if (minCapacity) where.capacity.gte = minCapacity;
      if (maxCapacity) where.capacity.lte = maxCapacity;
    }

    if (query.condition) where.condition = query.condition;
    if (query.transmission) where.transmission = query.transmission;
    if (query.fuelType?.length) where.fuelType = { in: query.fuelType };

    if (query.yearMin || query.yearMax) {
      where.year = {};
      if (query.yearMin) where.year.gte = query.yearMin;
      if (query.yearMax) where.year.lte = query.yearMax;
    }

    const groups = this.sortedGroups(where, query.sort, price.dealType);
    const [items, total] = await readGroupsInTurn(groups, { skip, take: limit }, {
      count: (group) => this.prisma.busListing.count({ where: group.where }),
      read: (group, slice) =>
        this.prisma.busListing.findMany({
          where: group.where,
          ...slice,
          // The id keeps pages stable on ties.
          orderBy: [...group.orderBy, { id: 'desc' }],
          include: {
            user: { select: USER_SELECT_LISTING_PUBLIC },
            images: { orderBy: { order: 'asc' } },
            governorateRef: true,
            wilayaRef: true,
          },
        }),
    });

    // List cards never need contact/contract data — strip for everyone (cache is shared)
    const result = {
      items: items.map((b) => stripModerationFields(stripMembersOnlyFields(b))),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
    if (isCacheable) {
      await this.redis.set(cKey, result, LIST_CACHE_TTL);
    }
    return result;
  }

  private sortedGroups(
    where: Prisma.BusListingWhereInput,
    sort: QueryBusListingsDto['sort'],
    dealType?: ListingType,
  ): SortedGroup<Prisma.BusListingWhereInput, Prisma.BusListingOrderByWithRelationInput>[] {
    if (sort === 'price_asc') return priceSortGroups(BUS_PRICES, { where, dealType, direction: 'asc' });
    if (sort === 'price_desc') return priceSortGroups(BUS_PRICES, { where, dealType, direction: 'desc' });
    if (sort === 'popular') return [{ where, orderBy: [{ viewCount: 'desc' }, { createdAt: 'desc' }] }];
    return [{ where, orderBy: [{ createdAt: 'desc' }] }];
  }

  /**
   * An ad keeps its maker's Arabic name, its English one, or words typed by hand. A maker of the catalog is
   * found under both of its names, and "Other" stands for every maker that is not in the catalog.
   */
  private async makeWhere(make: string): Promise<Prisma.BusListingWhereInput> {
    const catalog = await this.getManufacturers();
    const maker = busMakerNamed(catalog, make);
    if (maker) return madeBy(maker);
    if (make.trim().toLowerCase() === OTHER_MAKERS) {
      return { manufacturerId: null, NOT: namedAs(catalog.flatMap(namesOfBusMaker)) };
    }
    return { make: { contains: make.trim(), mode: 'insensitive' } };
  }

  /** The buses of the maker that an ad names, under either of its names. */
  private async sameMakerWhere(make: string): Promise<Prisma.BusListingWhereInput> {
    const maker = busMakerNamed(await this.getManufacturers(), make);
    return maker ? madeBy(maker) : namedAs([make]);
  }

  private textWhere(text: string): Promise<Prisma.BusListingWhereInput> {
    return sectionTextWhere(this.search, 'buses', text, () => columnsTextWhere('buses', text));
  }

  /** Applies the visibility gate + viewer-dependent field stripping, then counts the view. */
  private async serveDetail(bus: any, ip?: string, viewer?: VisibilityViewer | string | null) {
    if (!bus || bus.deletedAt) throw new NotFoundException('إعلان الباص غير موجود');
    assertEntityVisible('busListing', bus, bus.userId, viewer, 'إعلان الباص غير موجود');
    await this.countView(bus, ip, viewer);
    return stripModerationFieldsIfPublic(this.readableBy(bus, viewer), bus.userId, viewer);
  }

  private readableBy<T extends { userId: string }>(bus: T, viewer?: VisibilityViewer | string | null): T {
    if (isOwnerOrStaff(bus.userId, viewer)) return stripNeverExposedFields(bus);
    return viewerIdOf(viewer) ? asMemberReads(bus) : stripMembersOnlyFields(bus);
  }

  async findOne(id: string, ip?: string, viewer?: VisibilityViewer | string | null) {
    const cKey = this.cacheKey(`detail:${id}`);
    let bus = await this.redis.get<any>(cKey);

    if (!bus) {
      bus = await this.prisma.busListing.findFirst({
        where: { id, deletedAt: null },
        include: {
          user: { select: USER_SELECT_LISTING_PUBLIC },
          images: { orderBy: { order: 'asc' } },
          governorateRef: true,
          wilayaRef: true,
        },
      });
      if (!bus) throw new NotFoundException('إعلان الباص غير موجود');
      // The cache holds the full record; the gate and field stripping run on every read.
      await this.redis.set(cKey, bus, DETAIL_CACHE_TTL);
    }

    return this.serveDetail(bus, ip, viewer);
  }

  async findBySlug(slug: string, ip?: string, viewer?: VisibilityViewer | string | null) {
    const cKey = this.cacheKey(`slug:${slug}`);
    let bus = await this.redis.get<any>(cKey);

    if (!bus) {
      bus = await this.prisma.busListing.findFirst({
        where: { slug, deletedAt: null },
        include: {
          user: { select: USER_SELECT_LISTING_PUBLIC },
          images: { orderBy: { order: 'asc' } },
          governorateRef: true,
          wilayaRef: true,
        },
      });
      if (!bus) throw new NotFoundException('إعلان الباص غير موجود');
      await this.redis.set(cKey, bus, DETAIL_CACHE_TTL);
    }

    return this.serveDetail(bus, ip, viewer);
  }

  async findSimilar(id: string, limit = 8, viewer?: VisibilityViewer | string | null) {
    return executeSimilarListingsQuery({
      model: 'busListing',
      delegate: this.prisma.busListing,
      id,
      limit,
      viewer,
      notFoundMessage: 'إعلان الباص غير موجود',
      ownerField: 'userId',
      userBlocks: this.userBlocks,
      redis: this.redis,
      cachePrefix: 'busListing',
      cacheTtlSeconds: LIST_CACHE_TTL,
      originalSelect: {
        id: true, status: true, userId: true, hiddenByOwnerStatus: true, hiddenByModeration: true, deletedAt: true,
        dealType: true, hasContract: true, busType: true, make: true, year: true,
        price: true, dailyPrice: true,
      },
      buildSearch: async (original) => {
        const sameMaker = await this.sameMakerWhere(original.make);
        const isRent = original.dealType === 'RENTAL';
        const priceField = isRent ? 'dailyPrice' : 'price';
        const reference = isRent ? original.dailyPrice : original.price;
        const priceWindow = buildSimilarPriceWindow(priceField, reference);

        return {
          baseWhere: {
            status: 'ACTIVE',
            deletedAt: null,
            hiddenByOwnerStatus: false,
            hiddenByModeration: false,
            dealType: original.dealType,
            busType: original.busType,
          },
          narrowWhere: {
            ...sameMaker,
            year: { gte: original.year - 3, lte: original.year + 3 },
            ...priceWindow,
          },
          broaderWhere: sameMaker,
          referencePrice: reference,
          priceOf: (row) => (isRent ? row.dailyPrice : row.price),
          query: {
            include: {
              user: { select: USER_SELECT_LISTING_PUBLIC },
              ...LIST_FIRST_IMAGE_AND_COUNT_INCLUDE,
              governorateRef: true,
              wilayaRef: true,
            },
          },
        };
      },
      // Card data only: never expose contact/contract fields in a list
      transformResults: (items) => items.map((b) => stripMembersOnlyFields(b)),
    });
  }

  private async countView(
    bus: { id: string; userId: string },
    ip?: string,
    viewer?: VisibilityViewer | string | null,
  ) {
    if (await countsAsView(this.redis, ENTITY_TYPES.BUS_LISTING, bus.id, { ownerId: bus.userId, viewer, ip })) {
      await this.prisma.busListing.update({ where: { id: bus.id }, data: { viewCount: { increment: 1 } } });
    }
  }

  async myListings(userId: string, page = 1, limit = 20) {
    limit = Math.min(limit, 50);
    const skip = (page - 1) * limit;
    const where = { userId, deletedAt: null };

    const [items, total] = await Promise.all([
      this.prisma.busListing.findMany({
        where,
        skip,
        take: limit,
        // The id keeps pages stable on ties.
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: {
          images: { orderBy: { order: 'asc' }, take: 1 },
          ...IMAGE_COUNT_INCLUDE,
          governorateRef: true,
          wilayaRef: true,
        },
      }),
      this.prisma.busListing.count({ where }),
    ]);

    return { items, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }

  async update(id: string, userId: string, dto: UpdateBusListingDto) {
    const filterCheck = await this.contentFilter?.assertFieldsAllowed({
      title: dto.title,
      description: dto.description,
      make: dto.make,
      model: dto.model,
      plateNumber: dto.plateNumber,
      contractClient: dto.contractClient,
      features: dto.features,
    });
    const bus = await this.prisma.busListing.findUnique({ where: { id } });
    if (!bus || bus.deletedAt) throw new NotFoundException('إعلان الباص غير موجود');
    if (bus.userId !== userId) throw new ForbiddenException('غير مصرح لك بتعديل هذا الإعلان');

    // Fail fast on a stale client; the version-guarded UPDATE below still protects against races.
    if (dto.version !== bus.version) {
      throw new ConflictException('تم تعديل الإعلان من قبل مستخدم آخر أو أن النسخة غير متطابقة.');
    }

    const nextGovId = dto.governorateId !== undefined ? dto.governorateId : bus.governorateId;
    const nextWilayaId = dto.wilayaId !== undefined ? dto.wilayaId : bus.wilayaId;
    if (nextGovId || nextWilayaId) {
      await this.geoService.validateLocationPair(nextGovId ?? undefined, nextWilayaId ?? undefined);
    }

    // Status state machine validation
    if (dto.status) {
      assertOwnerTransition('buses', bus.status, dto.status, dto.dealType ?? bus.dealType);
      // Gate: re-activating a listing requires seller to have a profile phone
      if (dto.status === 'ACTIVE') {
        await this.sellerContactGate.assertCanPublish(userId);
      }
    }
    // After the transition check, so a refused status keeps its own answer.
    assertOwnerCanEdit(bus.status);
    assertOwnerCanSetDealType(bus, dto.dealType);

    // Log status transition
    const statusChanged = dto.status && dto.status !== bus.status;

    const cleanDto = stripDeprecatedContactFields(dto);

    const effectiveDealType = cleanDto.dealType ?? bus.dealType;
    const effectiveHasContract =
      cleanDto.hasContract !== undefined ? cleanDto.hasContract : bus.hasContract;
    const effectivePrice =
      cleanDto.price !== undefined
        ? cleanDto.price
        : bus.price != null
          ? Number(bus.price)
          : null;
    const effectiveDailyPrice =
      cleanDto.dailyPrice !== undefined
        ? cleanDto.dailyPrice
        : bus.dailyPrice != null
          ? Number(bus.dailyPrice)
          : null;
    const effectiveMonthlyPrice =
      cleanDto.monthlyPrice !== undefined
        ? cleanDto.monthlyPrice
        : bus.monthlyPrice != null
          ? Number(bus.monthlyPrice)
          : null;
    const effectiveCondition =
      cleanDto.condition !== undefined ? cleanDto.condition : bus.condition;
    const effectiveMileage =
      cleanDto.mileage !== undefined ? cleanDto.mileage : bus.mileage;
    const effectiveContractType =
      cleanDto.contractType !== undefined ? cleanDto.contractType : bus.contractType;
    const effectiveContractClient =
      cleanDto.contractClient !== undefined ? cleanDto.contractClient : bus.contractClient;
    const effectiveContractMonthly =
      cleanDto.contractMonthly !== undefined
        ? cleanDto.contractMonthly
        : bus.contractMonthly != null
          ? Number(bus.contractMonthly)
          : null;
    const effectiveContractDuration =
      cleanDto.contractDuration !== undefined ? cleanDto.contractDuration : bus.contractDuration;

    this.validateBusBusinessRules({
      dealType: effectiveDealType,
      hasContract: effectiveHasContract,
      price: effectivePrice,
      dailyPrice: effectiveDailyPrice,
      monthlyPrice: effectiveMonthlyPrice,
      condition: effectiveCondition,
      mileage: effectiveMileage,
      contractType: effectiveContractType,
      contractClient: effectiveContractClient,
      contractMonthly: effectiveContractMonthly,
      contractDuration: effectiveContractDuration,
    });

    await this.assertCatalogIds(cleanDto);
    const { version: _version, price, dailyPrice, monthlyPrice, contractMonthly, contractExpiry, ...fields } = cleanDto;
    const data: Prisma.BusListingUncheckedUpdateInput = {
      ...fields,
      price: toDecimal(price),
      dailyPrice: toDecimal(dailyPrice),
      monthlyPrice: toDecimal(monthlyPrice),
      contractMonthly: toDecimal(contractMonthly),
      contractExpiry: contractExpiry && new Date(contractExpiry),
    };

    let updated;
    try {
      updated = await this.prisma.$transaction(async (tx) => {
        if (dto.status === 'ACTIVE') {
          await lockListingRow(tx, 'buses', id);
          const imageCount = await tx.busListingImage.count({ where: { busListingId: id } });
          assertListingHasImagesForActive('buses', imageCount, effectiveDealType);
          await this.activeListingsLimitService.assertWithinLimit(userId, tx, 'buses');
        }
        // `version` in the unique filter makes a stale write fail with P2025 (-> 409 below)
        const res = await tx.busListing.update({
          where: { id, version: dto.version },
          data: { ...data, version: { increment: 1 } },
          include: {
            user: { select: USER_SELECT },
            images: { orderBy: { order: 'asc' } },
            governorateRef: true,
            wilayaRef: true,
          },
        });

        await tx.outboxEvent.create({
          data: {
            entityType: ENTITY_TYPES.BUS_LISTING,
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

    if (statusChanged) {
      await this.prisma.busListingStatusLog.create({
        data: {
          busListingId: id,
          fromStatus: bus.status,
          toStatus: dto.status!,
          changedBy: userId,
        },
      });
    }

    // Price audit trail
    if (dto.price !== undefined && String(dto.price) !== String(bus.price)) {
      await this.prisma.busListingPriceHistory.create({
        data: {
          busListingId: id,
          oldPrice: bus.price,
          newPrice: toDecimal(dto.price),
          changedBy: userId,
        },
      });
    }

    await this.invalidateCache(id);


    this.emitListingEvent(LISTING_EVENTS.UPDATED, updated, undefined, userId);
    if (statusChanged) {
      this.emitListingEvent(LISTING_EVENTS.STATUS_CHANGED, updated, updated.status, userId);
    }

    if (filterCheck?.flagged) {
      await this.contentFilter?.reportFlaggedContent({
        targetType: ReportTargetType.LISTING,
        targetId: updated.id,
        targetModel: 'busListing',
        targetOwnerId: userId,
      });
    }

    return updated;
  }

  async remove(id: string, userId: string) {
    const bus = await this.prisma.busListing.findUnique({ where: { id } });
    if (!bus) throw new NotFoundException('إعلان الباص غير موجود');
    if (bus.userId !== userId) throw new ForbiddenException('غير مصرح لك بحذف هذا الإعلان');

    await this.prisma.$transaction(async (tx) => {
      await tx.busListing.update({ where: { id }, data: { deletedAt: new Date() } });
      await tx.outboxEvent.create({
        data: {
          entityType: ENTITY_TYPES.BUS_LISTING,
          entityId: id,
          action: 'DELETE',
        },
      });
    });
    await this.invalidateCache(id);


    // Clean up orphaned conversations & favorites
    await this.prisma.cleanupPolymorphicOrphans('BUS_LISTING', id);

    this.emitListingEvent(LISTING_EVENTS.DELETED, bus, undefined, userId);

    return { message: 'تم حذف الإعلان بنجاح' };
  }

  async addImages(id: string, userId: string, urls: string[]) {
    const bus = await this.prisma.busListing.findUnique({ where: { id } });
    if (!bus || bus.deletedAt) throw new NotFoundException('إعلان الباص غير موجود');
    if (bus.userId !== userId) throw new ForbiddenException('غير مصرح');
    assertOwnerCanEdit(bus.status);

    const existing = await this.prisma.busListingImage.count({ where: { busListingId: id } });
    if (existing + urls.length > MAX_IMAGES_BY_SECTION.buses) {
      throwFieldValidationError(
        'images',
        'OUT_OF_RANGE',
        `الحد الأقصى ${MAX_IMAGES_BY_SECTION.buses} صور لكل إعلان — لديك ${existing} حالياً`,
      );
    }

    const images = await this.prisma.$transaction(
      urls.map((url, i) =>
        this.prisma.busListingImage.create({
          data: {
            url,
            order: existing + i,
            isPrimary: existing === 0 && i === 0,
            busListingId: id,
          },
        }),
      ),
    );

    return images;
  }

  async removeImage(imageId: string, userId: string) {
    const initial = await this.prisma.busListingImage.findUnique({
      where: { id: imageId },
      select: { id: true, busListingId: true },
    });
    if (!initial) throw new NotFoundException('الصورة غير موجودة');

    await this.prisma.$transaction(async (tx) => {
      await lockListingRow(tx, 'buses', initial.busListingId);

      const image = await tx.busListingImage.findUnique({
        where: { id: imageId },
        include: { busListing: { select: { userId: true, status: true, deletedAt: true } } },
      });
      if (!image || image.busListing.deletedAt) throw new NotFoundException('الصورة غير موجودة');
      if (image.busListing.userId !== userId) throw new ForbiddenException('غير مصرح');
      assertOwnerCanEdit(image.busListing.status);

      if (image.busListing.status === 'ACTIVE') {
        const remainingCount = await tx.busListingImage.count({
          where: { busListingId: image.busListingId },
        });
        if (remainingCount <= 1) {
          throwFieldValidationError('images', 'REQUIRED', 'لا يمكن حذف آخر صورة لإعلان نشط');
        }
      }

      await tx.busListingImage.delete({ where: { id: imageId } });

      // Reindex remaining image orders inside the same locked transaction
      const remaining = await tx.busListingImage.findMany({
        where: { busListingId: image.busListingId },
        orderBy: { order: 'asc' },
      });
      for (let i = 0; i < remaining.length; i += 1) {
        await tx.busListingImage.update({
          where: { id: remaining[i].id },
          data: { order: i, isPrimary: i === 0 },
        });
      }
    });

    return { message: 'تم حذف الصورة' };
  }

  // ════════════════════════════════════════════
  // Observability (Phase 4)
  // ════════════════════════════════════════════

  async getStatusHistory(listingId: string, userId: string) {
    const listing = await this.prisma.busListing.findUnique({ where: { id: listingId } });
    if (!listing) throw new NotFoundException('إعلان الباص غير موجود');
    if (listing.userId !== userId) throw new ForbiddenException('غير مصرح');

    return this.prisma.busListingStatusLog.findMany({
      where: { busListingId: listingId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getStats(listingId: string, userId: string) {
    const listing = await this.prisma.busListing.findUnique({ where: { id: listingId } });
    if (!listing) throw new NotFoundException('إعلان الباص غير موجود');
    if (listing.userId !== userId) throw new ForbiddenException('غير مصرح');

    const statusHistory = await this.prisma.busListingStatusLog.findMany({
      where: { busListingId: listingId },
      orderBy: { createdAt: 'desc' },
    });

    return {
      viewCount: listing.viewCount,
      status: listing.status,
      createdAt: listing.createdAt,
      statusHistory,
    };
  }

  private emitListingEvent(event: string, item: any, status?: string, actorId?: string) {
    try {
      const payload: ListingEventPayload = {
        entityType: ENTITY_TYPES.BUS_LISTING,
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
