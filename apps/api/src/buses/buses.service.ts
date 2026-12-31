import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  Logger,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { assertSectionDealType, MAX_IMAGES_BY_SECTION } from '../common/options';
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
import { generateSlug, IMAGE_COUNT_INCLUDE, USER_SELECT } from '../common/utils/entity.utils';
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

/** What a bus ad does not hold: a sale has no rent, a rental no sale price, and only a contract has terms. */
function termsNotHeld(dealType: ListingType, hasContract: boolean) {
  const ofTheOtherDeal =
    dealType === 'RENTAL' ? { price: null } : { dailyPrice: null, monthlyPrice: null, withDriver: false };
  if (hasContract) return ofTheOtherDeal;
  return {
    ...ofTheOtherDeal,
    contractType: null,
    contractClient: null,
    contractMonthly: null,
    contractDuration: null,
    contractExpiry: null,
  };
}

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

/** What visitors, lists and cards get: no owner-only and no contract data. */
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
import { MyListingsFilter, myListingsFilterWhere } from '../common/dto/my-listings-query.dto';
import {
  assertOwnerCanEdit,
  assertOwnerCanSetDealType,
  assertOwnerTransition,
} from '../common/listing-status/owner-status-policy';
import { StoredFilesService } from '../stored-files/stored-files.service';
import { duplicateListingConflict, staleVersionConflict } from '../common/errors/listing-conflicts';
import { assertFormRules } from '../common/form-rules/form-rules';
import { BUS_RULES } from '../common/form-rules/bus.rules';
import { createOnce, type ClaimSave } from '../common/save-operation/create-once';
import { replaceListingImages } from '../common/listing-images/replace-listing-images';

const CREATE_INCLUDE = {
  user: { select: USER_SELECT },
  images: true,
  governorateRef: true,
  wilayaRef: true,
} as const;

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
    private readonly storedFiles: StoredFilesService,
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
    return createOnce(
      this.prisma,
      { userId, entityType: ENTITY_TYPES.BUS_LISTING, operationId: dto.operationId },
      {
        create: (claim) => this.createListing(dto, userId, claim),
        load: (id) => this.prisma.busListing.findUniqueOrThrow({ where: { id }, include: CREATE_INCLUDE }),
      },
    );
  }

  private async createListing(dto: CreateBusListingDto, userId: string, claim: ClaimSave) {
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
    assertSectionDealType('buses', cleanDto.dealType);
    assertFormRules(BUS_RULES, {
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
    await this.storedFiles.assertCanAttach(userId, 'images', cleanDto.images);
    await this.geoService.validateLocationPair(cleanDto.governorateId, cleanDto.wilayaId);
    // Left out before the duplicate check, which compares what is stored.
    if (cleanDto.dealType === 'RENTAL') cleanDto.price = undefined;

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
      throw duplicateListingConflict();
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
          ...termsNotHeld(cleanDto.dealType, cleanDto.hasContract ?? false),
        },
        include: CREATE_INCLUDE,
      });

      await tx.outboxEvent.create({
        data: {
          entityType: ENTITY_TYPES.BUS_LISTING,
          entityId: createdBus.id,
          action: 'UPSERT',
        },
      });

      await claim(tx, createdBus.id);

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

  private async countView(
    bus: { id: string; userId: string },
    ip?: string,
    viewer?: VisibilityViewer | string | null,
  ) {
    if (await countsAsView(this.redis, ENTITY_TYPES.BUS_LISTING, bus.id, { ownerId: bus.userId, viewer, ip })) {
      await this.prisma.busListing.update({ where: { id: bus.id }, data: { viewCount: { increment: 1 } } });
    }
  }

  async myListings(userId: string, page = 1, limit = 20, filter: MyListingsFilter = {}) {
    limit = Math.min(limit, 50);
    const skip = (page - 1) * limit;
    const where = { userId, deletedAt: null, ...myListingsFilterWhere(filter) };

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
      throw staleVersionConflict();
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
    await this.storedFiles.assertCanAttach(userId, 'images', dto.images ?? []);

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

    assertSectionDealType('buses', effectiveDealType);
    assertFormRules(BUS_RULES, {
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
    const { version: _version, images, price, dailyPrice, monthlyPrice, contractMonthly, contractExpiry, ...fields } =
      cleanDto;
    const data: Prisma.BusListingUncheckedUpdateInput = {
      ...fields,
      price: toDecimal(price),
      dailyPrice: toDecimal(dailyPrice),
      monthlyPrice: toDecimal(monthlyPrice),
      contractMonthly: toDecimal(contractMonthly),
      contractExpiry: contractExpiry && new Date(contractExpiry),
      ...termsNotHeld(effectiveDealType, effectiveHasContract),
    };

    let updated;
    let droppedImages: string[] = [];
    try {
      updated = await this.prisma.$transaction(async (tx) => {
        if (images || dto.status === 'ACTIVE') {
          await lockListingRow(tx, 'buses', id);
        }
        if (images) {
          droppedImages = await replaceListingImages(tx, 'buses', id, images);
        }
        if (dto.status === 'ACTIVE') {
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
        throw staleVersionConflict();
      }
      throw e;
    }

    await Promise.all(droppedImages.map((url) => this.storedFiles.deleteIfUnreferenced(url)));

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
    if (data.price !== undefined && String(data.price) !== String(bus.price)) {
      await this.prisma.busListingPriceHistory.create({
        data: {
          busListingId: id,
          oldPrice: bus.price,
          newPrice: data.price as Prisma.Decimal | null,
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
    await this.storedFiles.assertCanAttach(userId, 'urls', urls);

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
