import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  HttpStatus,
  Logger,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { LISTING_EVENTS, ListingEventPayload } from '../common/events/listing.events';
import { Prisma, ListingStatus, ReportTargetType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { GeoService } from '../locations/geo.service';
import { ListingsRepository } from './listings.repository';
import { CreateListingDto } from './dto/create-listing.dto';
import { QueryListingsDto } from './dto/query-listings.dto';
import { UpdateListingDto } from './dto/update-listing.dto';
import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { assertOwnerCanEdit } from '../common/listing-status/owner-status-policy';
import { executeOwnerStatusCommand } from '../common/listing-status/owner-status-write';
import { assertListingVisible } from './listing-visibility';
import {
  stripModerationFields,
  stripModerationFieldsIfPublic,
  VisibilityViewer,
  viewerIdOf,
} from '../common/public-visibility';
import { countsAsView } from '../common/utils/view-count.helper';
import { CAR_PRICES, emptyLast, priceFilter, priceSortGroups, readGroupsInTurn } from '../common/utils/list-price.util';
import {
  BODY_TYPES,
  CANCELLATION_POLICIES,
  DRIVE_TYPES,
  MAX_IMAGES_BY_SECTION,
  matchContractOption,
} from '../common/options';
import { SellerContactGate } from '../common/services/seller-contact-gate.service';
import { ActiveListingsLimitService } from '../common/services/active-listings-limit.service';
import { stripDeprecatedContactFields } from '../common/utils/contact.utils';
import { UserBlocksService } from '../moderation/user-blocks.service';
import { ContentFilterService } from '../moderation/content-filter.service';
import { SearchService } from '../search/search.service';
import { columnsTextWhere, sectionTextWhere } from '../search/search-text';
import { throwFieldValidationError } from '../common/validation/field-error.helper';
import {
  areImagesOptional,
  assertListingHasImagesForActive,
  assertListingHasImagesForCreate,
  lockListingRow,
} from '../common/validation/listing-images.guard';


@Injectable()
export class ListingsService {
  private readonly logger = new Logger(ListingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly geoService: GeoService,
    private readonly repo: ListingsRepository,
    private readonly eventEmitter: EventEmitter2,
    private readonly sellerContactGate: SellerContactGate,
    private readonly activeListingsLimitService: ActiveListingsLimitService,
    @Optional() private readonly userBlocks?: UserBlocksService,
    @Optional() private readonly contentFilter?: ContentFilterService,
    @Optional() private readonly search?: SearchService,
  ) {}

  private validateCarBusinessRules(fields: {
    dealType: string;
    price?: number | null;
    dailyPrice?: number | null;
    monthlyPrice?: number | null;
    isPriceNegotiable?: boolean | null;
    condition?: string | null;
    fuelType?: string | null;
    bodyType?: string | null;
    driveType?: string | null;
    transmission?: string | null;
    exteriorColor?: string | null;
    mileage?: number | null;
  }): void {
    const { dealType } = fields;
    if (dealType === 'SALE') {
      if (!fields.price || fields.price <= 0) {
        throwFieldValidationError(
          'price',
          'OUT_OF_RANGE',
          'السعر مطلوب ويجب أن يكون أكبر من صفر لإعلانات البيع',
        );
      }
    } else if (dealType === 'RENTAL') {
      const hasDaily = Boolean(fields.dailyPrice && fields.dailyPrice > 0);
      const hasMonthly = Boolean(fields.monthlyPrice && fields.monthlyPrice > 0);
      if (!hasDaily && !hasMonthly) {
        throwFieldValidationError(
          'dailyPrice',
          'REQUIRED',
          'سعر الإيجار اليومي أو الشهري مطلوب لإعلانات الإيجار',
        );
      }
    } else if (dealType === 'WANTED') {
      const hasPrice = Boolean(fields.price && fields.price > 0);
      if (!hasPrice && !fields.isPriceNegotiable) {
        throwFieldValidationError(
          'price',
          'REQUIRED',
          'السعر مطلوب أو يجب تحديد قابلية التفاوض لإعلانات المطلوب',
        );
      }
    }

    if (dealType !== 'WANTED') {
      if (!fields.condition) {
        throwFieldValidationError('condition', 'REQUIRED', 'حالة السيارة مطلوبة');
      }
      if (!fields.fuelType) {
        throwFieldValidationError('fuelType', 'REQUIRED', 'نوع الوقود مطلوب');
      }
      if (!fields.bodyType) {
        throwFieldValidationError('bodyType', 'REQUIRED', 'نوع الهيكل مطلوب');
      }
      if (!fields.driveType) {
        throwFieldValidationError('driveType', 'REQUIRED', 'نظام الدفع مطلوب');
      }
      if (!fields.transmission) {
        throwFieldValidationError('transmission', 'REQUIRED', 'ناقل الحركة مطلوب');
      }
      if (!fields.exteriorColor || fields.exteriorColor.trim().length === 0) {
        throwFieldValidationError('exteriorColor', 'REQUIRED', 'اللون الخارجي مطلوب');
      }
    }

    if (dealType !== 'WANTED' && fields.condition !== 'NEW') {
      if (fields.mileage === undefined || fields.mileage === null) {
        throwFieldValidationError('mileage', 'REQUIRED', 'الممشى مطلوب للسيارات غير الجديدة');
      }
    }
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

  async getSuggestions(query: string) {
    const q = query.toLowerCase();
    
    // Simple fast query matching start of title, make, or model
    const listings = await this.prisma.listing.findMany({
      where: {
        OR: [
          { title: { contains: q, mode: 'insensitive' } },
          { make: { contains: q, mode: 'insensitive' } },
          { model: { contains: q, mode: 'insensitive' } },
        ],
        status: 'ACTIVE',
        hiddenByOwnerStatus: false,
        hiddenByModeration: false,
      },
      select: {
        title: true,
        make: true,
        model: true,
      },
      take: 20,
    });

    // Extract unique words or phrases that match
    const suggestions = new Set<string>();
    for (const item of listings) {
      if (item.make && item.make.toLowerCase().includes(q)) suggestions.add(item.make);
      if (item.model && item.model.toLowerCase().includes(q)) suggestions.add(item.model);
      if (item.title && item.title.toLowerCase().includes(q)) {
        if (item.title.length < 30) suggestions.add(item.title);
      }
    }

    return Array.from(suggestions).slice(0, 5);
  }

  private normalizeBodyType(value?: string | null): string | null | undefined {
    if (value === undefined) return undefined;
    if (value === null || value.trim() === '') return null;
    const matched = matchContractOption(value, BODY_TYPES);
    if (!matched) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        message: ['Invalid bodyType'],
        error: 'Bad Request',
        fieldErrors: [{ field: 'bodyType', code: 'INVALID_CHOICE' }],
      });
    }
    return matched;
  }

  private normalizeDriveType(value?: string | null): string | null | undefined {
    if (value === undefined) return undefined;
    if (value === null || value.trim() === '') return null;
    const matched = matchContractOption(value, DRIVE_TYPES);
    if (!matched) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        message: ['Invalid driveType'],
        error: 'Bad Request',
        fieldErrors: [{ field: 'driveType', code: 'INVALID_CHOICE' }],
      });
    }
    return matched;
  }

  private normalizeCancellationPolicy(value?: string | null): string | null | undefined {
    if (value === undefined) return undefined;
    if (value === null || value.trim() === '') return null;
    const matched = matchContractOption(value, CANCELLATION_POLICIES);
    if (!matched) {
      throw new BadRequestException({
        statusCode: HttpStatus.BAD_REQUEST,
        message: ['Invalid cancellationPolicy'],
        error: 'Bad Request',
        fieldErrors: [{ field: 'cancellationPolicy', code: 'INVALID_CHOICE' }],
      });
    }
    return matched;
  }

  async create(dto: CreateListingDto, sellerId: string) {
    const filterCheck = await this.contentFilter?.assertFieldsAllowed({
      title: dto.title,
      description: dto.description,
      exteriorColor: dto.exteriorColor,
      interior: dto.interior,
      cancellationPolicy: dto.cancellationPolicy,
      features: dto.features,
    });
    await this.sellerContactGate.assertCanPublish(sellerId);
    const cleanDto = stripDeprecatedContactFields(dto);
    if (cleanDto.images && cleanDto.images.length > MAX_IMAGES_BY_SECTION.cars) {
      throwFieldValidationError(
        'images',
        'OUT_OF_RANGE',
        `لا يمكن تجاوز ${MAX_IMAGES_BY_SECTION.cars} صورة`,
      );
    }
    assertListingHasImagesForCreate('cars', cleanDto.images, cleanDto.dealType);

    // ── Duplicate Detection (Business Rule Judgment Call) ──
    // A 5-minute block on exact same title/description could legitimately hit a seller posting two similar parts.
    // To mitigate false positives, we also require exact match on price and brandId.
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
    const duplicate = await this.prisma.listing.findFirst({
      where: {
        sellerId,
        title: dto.title,
        description: dto.description,
        price: dto.price ? new Prisma.Decimal(dto.price) : undefined,
        brandId: dto.brandId,
        createdAt: { gte: fiveMinutesAgo },
      },
    });

    if (duplicate) {
      throw new ConflictException('تم نشر إعلان مشابه جداً مؤخراً. يرجى الانتظار قليلاً.');
    }

    await this.geoService.validateLocationPair(dto.governorateId, dto.wilayaId);

    // Canonical Identity Validation
    const brand = await this.prisma.brand.findUnique({ where: { id: dto.brandId } });
    if (!brand) throw new BadRequestException('الماركة غير موجودة');
    
    const carModel = await this.prisma.carModel.findUnique({ where: { id: dto.carModelId } });
    if (!carModel) throw new BadRequestException('الموديل غير موجود');
    
    if (carModel.brandId !== dto.brandId) {
      throw new BadRequestException('الموديل لا يتبع للماركة المحددة');
    }

    let trimName: string | null = null;
    if (dto.carTrimId) {
      const carTrim = await this.prisma.carTrim.findUnique({ where: { id: dto.carTrimId } });
      if (!carTrim || carTrim.modelId !== dto.carModelId) {
        throw new BadRequestException('الفئة لا تتبع للموديل المحدد');
      }
      trimName = carTrim.name;
    }

    // Business rules parity with app wizard
    this.validateCarBusinessRules({
      dealType: cleanDto.dealType,
      price: cleanDto.price,
      dailyPrice: cleanDto.dailyPrice,
      monthlyPrice: cleanDto.monthlyPrice,
      isPriceNegotiable: cleanDto.isPriceNegotiable,
      condition: cleanDto.condition,
      fuelType: cleanDto.fuelType,
      bodyType: cleanDto.bodyType,
      driveType: cleanDto.driveType,
      transmission: cleanDto.transmission,
      exteriorColor: cleanDto.exteriorColor,
      mileage: cleanDto.mileage,
    });

    if (cleanDto.dealType !== 'RENTAL') {
      cleanDto.dailyPrice = undefined;
      cleanDto.monthlyPrice = undefined;
      cleanDto.withDriver = undefined;
      cleanDto.depositAmount = undefined;
      cleanDto.minRentalDays = undefined;
      cleanDto.kmLimitPerDay = undefined;
      cleanDto.cancellationPolicy = undefined;
      cleanDto.deliveryAvailable = undefined;
      cleanDto.insuranceIncluded = undefined;
      dto.dailyPrice = undefined;
      dto.monthlyPrice = undefined;
      dto.withDriver = undefined;
      dto.depositAmount = undefined;
      dto.minRentalDays = undefined;
      dto.kmLimitPerDay = undefined;
      dto.cancellationPolicy = undefined;
      dto.deliveryAvailable = undefined;
      dto.insuranceIncluded = undefined;
    }

    const slug = this.generateSlug(`${brand.name}-${carModel.name}-${dto.year}-${dto.title}`);

    const listing = await this.prisma.$transaction(async (tx) => {
      await this.activeListingsLimitService.assertWithinLimit(sellerId, tx, 'cars');
      return this.repo.create(
        {
          title: cleanDto.title,
          slug,
          description: cleanDto.description,
          make: brand.name,
          model: carModel.name,
          trim: trimName,
          year: cleanDto.year,
          price: new Prisma.Decimal(cleanDto.price ?? 0),
          mileage: cleanDto.mileage,
          fuelType: cleanDto.fuelType,
          transmission: cleanDto.transmission,
          bodyType: this.normalizeBodyType(cleanDto.bodyType),
          exteriorColor: cleanDto.exteriorColor,
          interior: cleanDto.interior,
          engineSize: cleanDto.engineSize,
          horsepower: cleanDto.horsepower,
          doors: cleanDto.doors,
          seats: cleanDto.seats,
          driveType: this.normalizeDriveType(cleanDto.driveType),
          features: cleanDto.features ?? [],
          currency: cleanDto.currency ?? 'OMR',
          isPriceNegotiable: cleanDto.isPriceNegotiable ?? false,
          ...(cleanDto.condition !== undefined && { condition: cleanDto.condition }),
          dealType: cleanDto.dealType,
          dailyPrice: cleanDto.dailyPrice ? new Prisma.Decimal(cleanDto.dailyPrice) : undefined,
          monthlyPrice: cleanDto.monthlyPrice ? new Prisma.Decimal(cleanDto.monthlyPrice) : undefined,
          withDriver: cleanDto.withDriver ?? false,
          depositAmount: cleanDto.depositAmount !== undefined ? new Prisma.Decimal(cleanDto.depositAmount) : undefined,
          minRentalDays: cleanDto.minRentalDays,
          kmLimitPerDay: cleanDto.kmLimitPerDay,
          cancellationPolicy: this.normalizeCancellationPolicy(cleanDto.cancellationPolicy),
          deliveryAvailable: cleanDto.deliveryAvailable ?? false,
          insuranceIncluded: cleanDto.insuranceIncluded ?? false,
          whatsappEnabled: cleanDto.whatsappEnabled ?? false,
          governorateRef: { connect: { id: cleanDto.governorateId } },
          wilayaRef: { connect: { id: cleanDto.wilayaId } },
          latitude: cleanDto.latitude,
          longitude: cleanDto.longitude,
          ...(cleanDto.brandId    && { brand:    { connect: { id: cleanDto.brandId    } } }),
          ...(cleanDto.carModelId && { carModel: { connect: { id: cleanDto.carModelId } } }),
          ...(cleanDto.carTrimId  && { carTrim:  { connect: { id: cleanDto.carTrimId  } } }),
          status: 'ACTIVE',
          seller: { connect: { id: sellerId } },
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
        tx,
      );
    }, { maxWait: 15000, timeout: 20000 });

    // Invalidate listings cache
    await this.redis.delPattern('listings:*');

    this.emitListingEvent(LISTING_EVENTS.CREATED, listing, undefined, sellerId);

    if (filterCheck?.flagged) {
      await this.contentFilter?.reportFlaggedContent({
        targetType: ReportTargetType.LISTING,
        targetId: listing.id,
        targetModel: 'listing',
        targetOwnerId: sellerId,
      });
    }

    return listing;
  }

  async findAll(query: QueryListingsDto, viewerId?: string) {
    const PUBLIC_STATUSES: ListingStatus[] = [ListingStatus.ACTIVE, ListingStatus.SOLD, ListingStatus.RENTED];
    const effectiveStatus = query.status && PUBLIC_STATUSES.includes(query.status)
      ? query.status
      : ListingStatus.ACTIVE;

    const blockedIds = await this.blockedSellerIds(viewerId);

    const sanitizedQuery = { ...query, status: effectiveStatus };

    const text = query.search?.trim();
    // The cache is shared, so a viewer's blocked sellers bypass it. So does a text: the search index
    // follows a new listing by a second or two, and a cached answer would keep it out for minutes.
    const isCacheable = blockedIds.length === 0 && !text;
    const cacheKey = `listings:${JSON.stringify(sanitizedQuery)}`;
    if (isCacheable) {
      const cached = await this.redis.get(cacheKey);
      if (cached) {
        return cached;
      }
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.ListingWhereInput = {};

    const and: Prisma.ListingWhereInput[] = [];
    if (blockedIds.length > 0) and.push({ sellerId: { notIn: blockedIds } });
    if (text) and.push(await this.textWhere(text, effectiveStatus));
    const price = priceFilter(CAR_PRICES, { dealType: query.dealType, min: query.priceMin, max: query.priceMax });
    and.push(...price.where);
    if (and.length > 0) where.AND = and;

    if (query.make) where.make = { equals: query.make, mode: 'insensitive' };
    if (query.model) where.model = { equals: query.model, mode: 'insensitive' };
    if (query.trim) where.trim = { equals: query.trim, mode: 'insensitive' };
    if (query.fuelType?.length) where.fuelType = { in: query.fuelType };
    if (query.transmission) where.transmission = query.transmission;
    if (query.conditions && query.conditions.length > 0) {
      where.condition = { in: query.conditions };
    } else if (query.condition) {
      where.condition = query.condition;
    }
    if (query.bodyType) {
      const normalizedBody = this.normalizeBodyType(query.bodyType);
      if (normalizedBody) where.bodyType = normalizedBody;
    }
    if (query.driveType) {
      const normalizedDrive = this.normalizeDriveType(query.driveType);
      if (normalizedDrive) where.driveType = normalizedDrive;
    }
    if (query.governorateId) where.governorateId = query.governorateId;
    if (query.wilayaId) where.wilayaId = query.wilayaId;
    if (query.sellerId) where.sellerId = query.sellerId;
    if (price.dealType) where.dealType = price.dealType;
    where.status = effectiveStatus;
    where.hiddenByOwnerStatus = false;
    where.hiddenByModeration = false;

    if (query.yearMin || query.yearMax) {
      where.year = {};
      if (query.yearMin) where.year.gte = query.yearMin;
      if (query.yearMax) where.year.lte = query.yearMax;
    }

    if (query.mileageMin || query.mileageMax) {
      where.mileage = {};
      if (query.mileageMin) where.mileage.gte = query.mileageMin;
      if (query.mileageMax) where.mileage.lte = query.mileageMax;
    }

    const sortBy = query.sortBy ?? 'createdAt';
    const direction = query.sortOrder ?? 'desc';
    const [items, total] =
      sortBy === 'price'
        ? await readGroupsInTurn(
            priceSortGroups(CAR_PRICES, { where, dealType: price.dealType, direction }),
            { skip, take: limit },
            {
              count: (group) => this.repo.count(group.where),
              read: (group, slice) => this.repo.readSlice(group.where, group.orderBy, slice),
            },
          )
        : await this.repo.findMany(where, { [sortBy]: sortBy === 'mileage' ? emptyLast(direction) : direction }, skip, limit);

    const result = {
      items: items.map((item) => stripModerationFields(item as Record<string, unknown>)),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };

    if (isCacheable) {
      await this.redis.set(cacheKey, result, 300);
    }

    return result;
  }

  /** What `findAll` would count for each maker with no other filter, in one query. */
  async countByMake(viewerId?: string) {
    const blockedIds = await this.blockedSellerIds(viewerId);
    const isCacheable = blockedIds.length === 0;
    // Under `listings:`, so a change to any listing drops it with the cached lists.
    const cacheKey = 'listings:brand-counts';
    if (isCacheable) {
      const cached = await this.redis.get(cacheKey);
      if (cached) return cached;
    }

    const items = await this.repo.countByMake({
      status: ListingStatus.ACTIVE,
      hiddenByOwnerStatus: false,
      hiddenByModeration: false,
      ...(blockedIds.length > 0 && { sellerId: { notIn: blockedIds } }),
    });
    const result = { items };
    if (isCacheable) await this.redis.set(cacheKey, result, 300);
    return result;
  }

  private async blockedSellerIds(viewerId?: string): Promise<string[]> {
    if (!viewerId) return [];
    return (await this.userBlocks?.getBlockedIdsByBlocker(viewerId)) ?? [];
  }

  /** The search index holds active listings only: a text among sold or rented ones is matched in PostgreSQL. */
  private async textWhere(text: string, status: ListingStatus): Promise<Prisma.ListingWhereInput> {
    const inPostgres = () => columnsTextWhere('listings', text);
    return status === ListingStatus.ACTIVE
      ? sectionTextWhere(this.search, 'listings', text, inPostgres)
      : inPostgres();
  }

  async findMyListings(query: QueryListingsDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.ListingWhereInput = {};
    if (query.sellerId) where.sellerId = query.sellerId;
    if (query.status) where.status = query.status;
    if (query.search) {
      where.OR = [
        { title: { contains: query.search, mode: 'insensitive' } },
        { make: { contains: query.search, mode: 'insensitive' } },
        { model: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const orderBy: Prisma.ListingOrderByWithRelationInput = {
      [query.sortBy ?? 'createdAt']: query.sortOrder ?? 'desc',
    };

    const [items, total] = await this.repo.findMany(where, orderBy, skip, limit);

    return {
      items,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async findOne(id: string, viewer?: VisibilityViewer | string | null, ip?: string) {
    const cacheKey = `listing:${id}`;
    
    let listing = await this.redis.get<any>(cacheKey);
    if (!listing) {
      listing = await this.repo.findById(id);

      if (!listing) {
        throw new NotFoundException('الإعلان غير موجود');
      }

      await this.redis.set(cacheKey, listing, 600); // 10 minutes
    }

    assertListingVisible(listing, viewer);

    if (await countsAsView(this.redis, 'LISTING', listing.id, { ownerId: listing.sellerId, viewer, ip })) {
      await this.repo.incrementViewCount(listing.id);
    }

    return stripModerationFieldsIfPublic(listing, listing.sellerId, viewer);
  }

  async findBySlug(slug: string, viewer?: VisibilityViewer | string | null, ip?: string) {
    const listing = await this.repo.findBySlug(slug);

    if (!listing) {
      throw new NotFoundException('الإعلان غير موجود');
    }

    assertListingVisible(listing, viewer);

    if (await countsAsView(this.redis, 'LISTING', listing.id, { ownerId: listing.sellerId, viewer, ip })) {
      await this.repo.incrementViewCount(listing.id);
    }

    return stripModerationFieldsIfPublic(listing, listing.sellerId, viewer);
  }

  async findSimilar(id: string, limit = 8, viewer?: VisibilityViewer | string | null) {
    const original = await this.repo.findById(id);
    if (!original) {
      throw new NotFoundException('الإعلان غير موجود');
    }

    assertListingVisible(original, viewer);

    // The cache is shared, so a viewer with blocked sellers neither reads nor writes it.
    const blockedIds = (await this.userBlocks?.getBlockedIdsByBlocker(viewerIdOf(viewer))) ?? [];
    const isCacheable = blockedIds.length === 0;
    const cacheKey = `listings:similar:${id}:${limit}`;
    if (isCacheable) {
      const cached = await this.redis.get<any>(cacheKey);
      if (cached) return cached;
    }
    const notBlocked: Prisma.ListingWhereInput = isCacheable ? {} : { sellerId: { notIn: blockedIds } };

    const referencePrice = original.dealType === 'RENTAL' ? original.dailyPrice : original.price;
    const toNum = (val: any): number => {
      if (val == null) return 0;
      if (typeof val === 'number') return val;
      if (typeof val === 'object' && typeof val.toNumber === 'function') return val.toNumber();
      const n = Number(val);
      return isNaN(n) ? 0 : n;
    };
    const numericPrice = toNum(referencePrice);
    const hasPrice = numericPrice > 0;
    const priceMin = hasPrice ? numericPrice * 0.7 : undefined;
    const priceMax = hasPrice ? numericPrice * 1.3 : undefined;

    const narrowWhere: Prisma.ListingWhereInput = {
      ...notBlocked,
      id: { not: id },
      status: 'ACTIVE',
      hiddenByOwnerStatus: false,
      hiddenByModeration: false,
      dealType: original.dealType,
      make: { equals: original.make, mode: 'insensitive' },
      model: { equals: original.model, mode: 'insensitive' },
      year: { gte: original.year - 3, lte: original.year + 3 },
      ...(hasPrice
        ? original.dealType === 'RENTAL'
          ? { dailyPrice: { gte: new Prisma.Decimal(priceMin!), lte: new Prisma.Decimal(priceMax!) } }
          : { price: { gte: new Prisma.Decimal(priceMin!), lte: new Prisma.Decimal(priceMax!) } }
        : {}),
    };

    const candidateLimit = limit * 3;
    const narrowRes = await this.repo.findMany(
      narrowWhere,
      { createdAt: 'desc' },
      0,
      candidateLimit,
    );
    const narrowCandidates = Array.isArray(narrowRes) && Array.isArray(narrowRes[0]) ? narrowRes[0] : [];

    let sortedNarrow = narrowCandidates;
    if (hasPrice) {
      sortedNarrow = [...narrowCandidates].sort((a, b) => {
        const aPrice = toNum(original.dealType === 'RENTAL' ? a.dailyPrice : a.price);
        const bPrice = toNum(original.dealType === 'RENTAL' ? b.dailyPrice : b.price);
        const diffA = Math.abs(aPrice - numericPrice);
        const diffB = Math.abs(bPrice - numericPrice);
        if (diffA !== diffB) return diffA - diffB;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
    }

    let results = sortedNarrow.slice(0, limit);

    if (results.length < limit) {
      const remaining = limit - results.length;
      const excludedIds = [id, ...results.map((r: any) => r.id)];
      const broaderWhere: Prisma.ListingWhereInput = {
        ...notBlocked,
        id: { notIn: excludedIds },
        status: 'ACTIVE',
        hiddenByOwnerStatus: false,
        hiddenByModeration: false,
        dealType: original.dealType,
        make: { equals: original.make, mode: 'insensitive' },
      };

      const broaderRes = await this.repo.findMany(
        broaderWhere,
        { createdAt: 'desc' },
        0,
        remaining,
      );
      const broaderItems = Array.isArray(broaderRes) && Array.isArray(broaderRes[0]) ? broaderRes[0] : [];

      results = [...results, ...broaderItems];
    }

    if (isCacheable) await this.redis.set(cacheKey, results, 300);
    return results;
  }

  async update(id: string, dto: UpdateListingDto, userId: string) {
    const filterCheck = await this.contentFilter?.assertFieldsAllowed({
      title: dto.title,
      description: dto.description,
      exteriorColor: dto.exteriorColor,
      interior: dto.interior,
      cancellationPolicy: dto.cancellationPolicy,
      features: dto.features,
    });
    const cleanDto = stripDeprecatedContactFields(dto);
    const listing = await this.repo.findById(id);
    if (!listing) {
      throw new NotFoundException('الإعلان غير موجود');
    }

    if (listing.sellerId !== userId) {
      throw new ForbiddenException('لا يمكنك تعديل إعلان غيرك');
    }

    assertOwnerCanEdit(listing.status);

    const nextGovId = cleanDto.governorateId !== undefined ? cleanDto.governorateId : listing.governorateId;
    const nextWilayaId = cleanDto.wilayaId !== undefined ? cleanDto.wilayaId : listing.wilayaId;
    if (nextGovId || nextWilayaId) {
      await this.geoService.validateLocationPair(nextGovId ?? undefined, nextWilayaId ?? undefined);
    }

    const data: Prisma.ListingUpdateInput = {};

    // Merged state validation (effective stored + sent values)
    const effectiveDealType = dto.dealType !== undefined ? dto.dealType : listing.dealType;
    const effectivePrice = dto.price !== undefined ? dto.price : Number(listing.price);
    const effectiveDailyPrice =
      dto.dailyPrice !== undefined
        ? dto.dailyPrice
        : listing.dailyPrice != null
          ? Number(listing.dailyPrice)
          : null;
    const effectiveMonthlyPrice =
      dto.monthlyPrice !== undefined
        ? dto.monthlyPrice
        : listing.monthlyPrice != null
          ? Number(listing.monthlyPrice)
          : null;
    const effectiveIsPriceNegotiable =
      dto.isPriceNegotiable !== undefined ? dto.isPriceNegotiable : listing.isPriceNegotiable;
    const effectiveCondition = dto.condition !== undefined ? dto.condition : listing.condition;
    const effectiveFuelType = dto.fuelType !== undefined ? dto.fuelType : listing.fuelType;
    const effectiveBodyType = dto.bodyType !== undefined ? dto.bodyType : listing.bodyType;
    const effectiveDriveType = dto.driveType !== undefined ? dto.driveType : listing.driveType;
    const effectiveTransmission =
      dto.transmission !== undefined ? dto.transmission : listing.transmission;
    const effectiveExteriorColor =
      dto.exteriorColor !== undefined ? dto.exteriorColor : listing.exteriorColor;
    const effectiveMileage = dto.mileage !== undefined ? dto.mileage : listing.mileage;

    this.validateCarBusinessRules({
      dealType: effectiveDealType,
      price: effectivePrice,
      dailyPrice: effectiveDailyPrice,
      monthlyPrice: effectiveMonthlyPrice,
      isPriceNegotiable: effectiveIsPriceNegotiable,
      condition: effectiveCondition,
      fuelType: effectiveFuelType,
      bodyType: effectiveBodyType,
      driveType: effectiveDriveType,
      transmission: effectiveTransmission,
      exteriorColor: effectiveExteriorColor,
      mileage: effectiveMileage,
    });

    if (effectiveDealType !== 'RENTAL') {
      data.dailyPrice = null;
      data.monthlyPrice = null;
      data.withDriver = false;
      data.depositAmount = null;
      data.minRentalDays = null;
      data.kmLimitPerDay = null;
    }

    // Canonical Identity Update
    if (dto.brandId || dto.carModelId || dto.carTrimId !== undefined) {
      const targetBrandId = dto.brandId ?? listing.brandId;
      const targetModelId = dto.carModelId ?? listing.carModelId;
      const targetTrimId = dto.carTrimId !== undefined ? dto.carTrimId : listing.carTrimId;
      
      if (!targetBrandId || !targetModelId) {
        throw new BadRequestException('البيانات الأساسية للمركبة مفقودة');
      }
      
      const brand = await this.prisma.brand.findUnique({ where: { id: targetBrandId } });
      const carModel = await this.prisma.carModel.findUnique({ where: { id: targetModelId } });
      if (!brand || !carModel) throw new BadRequestException('الماركة أو الموديل غير موجود');
      if (carModel.brandId !== targetBrandId) throw new BadRequestException('الموديل لا يتبع للماركة');
      
      data.make = brand.name;
      data.model = carModel.name;
      
      if (targetTrimId) {
        const carTrim = await this.prisma.carTrim.findUnique({ where: { id: targetTrimId } });
        if (!carTrim || carTrim.modelId !== targetModelId) throw new BadRequestException('الفئة لا تتبع للموديل');
        data.trim = carTrim.name;
      } else {
        data.trim = null;
      }
    }

    if (dto.title !== undefined) data.title = dto.title;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.year !== undefined) data.year = dto.year;
    if (dto.price !== undefined) data.price = new Prisma.Decimal(dto.price);
    if (dto.mileage !== undefined) data.mileage = dto.mileage;
    if (dto.fuelType !== undefined) data.fuelType = dto.fuelType;
    if (dto.transmission !== undefined) data.transmission = dto.transmission;
    if (dto.bodyType !== undefined) data.bodyType = this.normalizeBodyType(dto.bodyType);
    if (dto.exteriorColor !== undefined) data.exteriorColor = dto.exteriorColor;
    if (dto.interior !== undefined) data.interior = dto.interior;
    if (dto.engineSize !== undefined) data.engineSize = dto.engineSize;
    if (dto.horsepower !== undefined) data.horsepower = dto.horsepower;
    if (dto.doors !== undefined) data.doors = dto.doors;
    if (dto.seats !== undefined) data.seats = dto.seats;
    if (dto.driveType !== undefined) data.driveType = this.normalizeDriveType(dto.driveType);
    if (dto.features !== undefined) data.features = dto.features;
    if (dto.currency !== undefined) data.currency = dto.currency;
    if (dto.isPriceNegotiable !== undefined) data.isPriceNegotiable = dto.isPriceNegotiable;
    if (dto.condition !== undefined) data.condition = dto.condition;
    if (dto.governorateId !== undefined) {
      if (dto.governorateId) data.governorateRef = { connect: { id: dto.governorateId } };
      else data.governorateRef = { disconnect: true };
    }
    if (dto.wilayaId !== undefined) {
      if (dto.wilayaId) data.wilayaRef = { connect: { id: dto.wilayaId } };
      else data.wilayaRef = { disconnect: true };
    }
    if (dto.latitude !== undefined) data.latitude = dto.latitude;
    if (dto.longitude !== undefined) data.longitude = dto.longitude;
    if (dto.dealType !== undefined) data.dealType = dto.dealType;
    if (dto.dailyPrice !== undefined) data.dailyPrice = dto.dailyPrice ? new Prisma.Decimal(dto.dailyPrice) : null;
    if (dto.monthlyPrice !== undefined) data.monthlyPrice = dto.monthlyPrice ? new Prisma.Decimal(dto.monthlyPrice) : null;
    if (dto.withDriver !== undefined) data.withDriver = dto.withDriver;
    if (dto.depositAmount !== undefined) data.depositAmount = dto.depositAmount ? new Prisma.Decimal(dto.depositAmount) : null;
    if (dto.minRentalDays !== undefined) data.minRentalDays = dto.minRentalDays;
    if (dto.kmLimitPerDay !== undefined) data.kmLimitPerDay = dto.kmLimitPerDay;
    if (dto.cancellationPolicy !== undefined) {
      data.cancellationPolicy = this.normalizeCancellationPolicy(dto.cancellationPolicy);
    }
    if (dto.deliveryAvailable !== undefined) data.deliveryAvailable = dto.deliveryAvailable;
    if (dto.insuranceIncluded !== undefined) data.insuranceIncluded = dto.insuranceIncluded;
    if (dto.whatsappEnabled !== undefined) data.whatsappEnabled = dto.whatsappEnabled;
    if (dto.brandId !== undefined)    data.brand    = dto.brandId    ? { connect: { id: dto.brandId    } } : { disconnect: true };
    if (dto.carModelId !== undefined) data.carModel = dto.carModelId ? { connect: { id: dto.carModelId } } : { disconnect: true };
    if (dto.carTrimId !== undefined)  data.carTrim  = dto.carTrimId  ? { connect: { id: dto.carTrimId  } } : { disconnect: true };

    let updated;
    try {
      if (dto.dealType !== undefined) {
        updated = await this.prisma.$transaction(
          async (tx) => {
            await lockListingRow(tx, 'cars', id);
            const locked = await tx.listing.findUnique({
              where: { id },
              select: { status: true, dealType: true },
            });
            if (!locked) {
              throw new NotFoundException('الإعلان غير موجود');
            }
            const effectiveLockedDealType = dto.dealType ?? locked.dealType;
            if (locked.status === 'ACTIVE' && !areImagesOptional('cars', effectiveLockedDealType)) {
              const imageCount = await tx.listingImage.count({ where: { listingId: id } });
              assertListingHasImagesForActive('cars', imageCount, effectiveLockedDealType);
            }
            return this.repo.update(id, data, dto.version, tx);
          },
          { maxWait: 15000, timeout: 20000 },
        );
      } else {
        updated = await this.repo.update(id, data, dto.version);
      }
    } catch (e: any) {
      if (e?.code === 'P2025' || (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025')) {
        throw new ConflictException('تم تعديل الإعلان من قبل مستخدم آخر أو أن النسخة غير متطابقة.');
      }
      throw e;
    }

    // Invalidate cache
    await this.redis.delPattern('listings:*');
    await this.redis.del(`listing:${id}`);

    this.emitListingEvent(LISTING_EVENTS.UPDATED, updated, undefined, userId);

    if (filterCheck?.flagged) {
      await this.contentFilter?.reportFlaggedContent({
        targetType: ReportTargetType.LISTING,
        targetId: updated.id,
        targetModel: 'listing',
        targetOwnerId: userId,
      });
    }

    return updated;
  }

  // ─── Status Commands & Transitions ───

  private async executeStatusTransition(id: string, userId: string, targetStatus: ListingStatus, expectedVersion: number) {
    return executeOwnerStatusCommand(
      {
        prisma: this.prisma,
        sellerContactGate: this.sellerContactGate,
        activeListingsLimit: this.activeListingsLimitService,
      },
      {
        section: 'cars',
        entityType: ENTITY_TYPES.LISTING,
        id,
        userId,
        to: targetStatus,
        version: expectedVersion,
        messages: { notFound: 'الإعلان غير موجود', notOwner: 'لا يمكنك تعديل إعلان غيرك' },
        load: async () => {
          const listing = await this.repo.findById(id);
          if (!listing) return null;
          const { sellerId: ownerId, status, dealType } = listing;
          return { ownerId, status, dealType, isDeleted: false };
        },
        countImages: (tx) => tx.listingImage.count({ where: { listingId: id } }),
        write: (tx, change) => this.repo.writeOwnerStatus(tx, change),
        afterCommit: async (listing) => {
          await this.redis.delPattern('listings:*');
          await this.redis.del(`listing:${id}`);
          this.emitListingEvent(LISTING_EVENTS.STATUS_CHANGED, listing, listing.status, userId);
        },
      },
    );
  }

  async submitListing(id: string, userId: string, expectedVersion: number) {
    await this.sellerContactGate.assertCanPublish(userId);
    return this.executeStatusTransition(id, userId, 'ACTIVE', expectedVersion);
  }

  async markListingSold(id: string, userId: string, expectedVersion: number) {
    return this.executeStatusTransition(id, userId, 'SOLD', expectedVersion);
  }

  async archiveListing(id: string, userId: string, expectedVersion: number) {
    return this.executeStatusTransition(id, userId, 'ARCHIVED', expectedVersion);
  }

  async restoreListing(id: string, userId: string, expectedVersion: number) {
    await this.sellerContactGate.assertCanPublish(userId);
    return this.executeStatusTransition(id, userId, 'ACTIVE', expectedVersion);
  }

  async remove(id: string, userId: string) {
    const listing = await this.repo.findById(id);
    if (!listing) {
      throw new NotFoundException('الإعلان غير موجود');
    }

    if (listing.sellerId !== userId) {
      throw new ForbiddenException('لا يمكنك حذف إعلان غيرك');
    }

    await this.repo.delete(id);

    // Clean up orphaned conversations & favorites
    await this.prisma.cleanupPolymorphicOrphans('LISTING', id);

    // Invalidate cache
    await this.redis.delPattern('listings:*');
    await this.redis.del(`listing:${id}`);

    this.emitListingEvent(LISTING_EVENTS.DELETED, listing, undefined, userId);

    return { message: 'تم حذف الإعلان بنجاح' };
  }

  private emitListingEvent(event: string, item: any, status?: string, actorId?: string) {
    try {
      const payload: ListingEventPayload = {
        entityType: ENTITY_TYPES.LISTING,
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
