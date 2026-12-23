import { BadRequestException, ConflictException, HttpStatus, Injectable, Optional } from '@nestjs/common';
import { Prisma, ReportTargetType, ServiceType } from '@prisma/client';
import { isValidServiceSpecialization, MAX_IMAGES_BY_SECTION } from '../common/options';
import { throwFieldValidationError } from '../common/validation/field-error.helper';
import { lockListingRow } from '../common/validation/listing-images.guard';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { INDEXES, SearchService } from '../search/search.service';
import { columnsTextWhere, sectionTextWhere } from '../search/search-text';
import {
  BaseListingRow,
  BaseListingService,
  BaseListingUpdateHooks,
  ListingConfig,
} from '../common/services/base-listing.service';
import { OwnerStatusRowChange } from '../common/listing-status/owner-status-write';
import { CreateServiceDto, SERVICE_PRICE_RANGE_MESSAGE } from './dto/create-service.dto';
import { UpdateServiceDto } from './dto/update-service.dto';
import { QueryServicesDto } from './dto/query-services.dto';

import { GeoService } from '../locations/geo.service';
import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { SellerContactGate } from '../common/services/seller-contact-gate.service';
import { ActiveListingsLimitService } from '../common/services/active-listings-limit.service';
import { UserBlocksService } from '../moderation/user-blocks.service';
import { ContentFilterService } from '../moderation/content-filter.service';
import { stripModerationFields, VisibilityViewer } from '../common/public-visibility';
import { USER_SELECT_PUBLIC } from '../common/constants/user-select.constant';
import { LIST_FIRST_IMAGE_AND_COUNT_INCLUDE } from '../common/utils/entity.utils';
import { toDecimal } from '../common/utils/decimal.util';
import {
  buildSimilarPriceWindow,
  executeSimilarListingsQuery,
} from '../common/utils/similar-listings.util';

function priceNumber(value: Prisma.Decimal | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === 'number' ? value : value.toNumber();
  return Number.isFinite(n) ? n : null;
}

/** Throws the same 400 the DTO gives when the top price ends up below the lowest price. */
function assertServicePriceRange(
  priceFrom: Prisma.Decimal | number | null | undefined,
  priceTo: Prisma.Decimal | number | null | undefined,
): void {
  const from = priceNumber(priceFrom);
  const to = priceNumber(priceTo);
  if (from === null || to === null || to >= from) return;
  throw new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    message: SERVICE_PRICE_RANGE_MESSAGE,
    error: 'Bad Request',
    fieldErrors: [{ field: 'priceTo', code: 'OUT_OF_RANGE' }],
  });
}

@Injectable()
export class ServicesService extends BaseListingService {
  protected readonly imageSection = 'services' as const;

  protected readonly config: ListingConfig = {
    modelName: 'carService',
    meiliIndex: INDEXES.SERVICES,
    entityType: ENTITY_TYPES.CAR_SERVICE,
    notFoundMsg: 'الخدمة غير موجودة',
    vertical: 'services',
  };

  protected lockRowInTx(tx: Prisma.TransactionClient, id: string): Promise<void> {
    return lockListingRow(tx, 'services', id);
  }

  protected findUniqueInTx(tx: Prisma.TransactionClient, id: string): Promise<BaseListingRow | null> {
    return tx.carService.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        status: true,
        version: true,
        deletedAt: true,
        hiddenByOwnerStatus: true,
      },
    });
  }

  protected countImagesInTx(tx: Prisma.TransactionClient, id: string): Promise<number> {
    return tx.carServiceImage.count({ where: { carServiceId: id } });
  }

  protected updateStatusInTx(tx: Prisma.TransactionClient, change: OwnerStatusRowChange) {
    return tx.carService.update({
      where: { id: change.id, version: change.version, status: change.from, deletedAt: null },
      data: { status: change.to, version: { increment: 1 } },
    });
  }

  constructor(
    private readonly geoService: GeoService,
    prisma: PrismaService,
    redis: RedisService,
    eventEmitter: EventEmitter2,
    sellerContactGate: SellerContactGate,
    activeListingsLimitService: ActiveListingsLimitService,
    @Optional() userBlocks?: UserBlocksService,
    @Optional() private readonly contentFilter?: ContentFilterService,
    @Optional() private readonly search?: SearchService,
  ) {
    super(prisma, redis, eventEmitter, sellerContactGate, activeListingsLimitService, userBlocks);
  }

  protected buildCreateData(dto: CreateServiceDto, slug: string, userId: string) {
    return {
      title: dto.title,
      slug,
      description: dto.description,
      serviceType: dto.serviceType,
      providerType: dto.providerType,
      providerName: dto.providerName,
      specializations: dto.specializations ?? [],
      priceFrom: dto.priceFrom ? new Prisma.Decimal(dto.priceFrom) : undefined,
      priceTo: dto.priceTo ? new Prisma.Decimal(dto.priceTo) : undefined,
      currency: dto.currency ?? 'OMR',
      isHomeService: dto.isHomeService ?? false,
      workingHoursOpen: dto.workingHoursOpen,
      workingHoursClose: dto.workingHoursClose,
      workingDays: dto.workingDays ?? [],
      governorateId: dto.governorateId,
      wilayaId: dto.wilayaId,
      address: dto.address,
      latitude: dto.latitude,
      longitude: dto.longitude,
      whatsappEnabled: dto.whatsappEnabled ?? false,
      website: dto.website,
      userId,
      ...(dto.images && dto.images.length > 0 && {
        images: {
          create: dto.images.map((url, i) => ({
            url,
            order: i,
            isPrimary: i === 0,
          })),
        },
      }),
    };
  }

  private assertValidSpecializations(
    specializations: string[] | undefined,
    serviceType?: ServiceType,
  ): void {
    if (!specializations || specializations.length === 0) return;
    for (const key of specializations) {
      if (!isValidServiceSpecialization(key, serviceType)) {
        throw new BadRequestException({
          statusCode: HttpStatus.BAD_REQUEST,
          message: ['التخصص غير صالح'],
          error: 'Bad Request',
          fieldErrors: [{ field: 'specializations', code: 'INVALID_CHOICE' }],
        });
      }
    }
  }

  async create(dto: CreateServiceDto, userId: string) {
    this.assertValidSpecializations(dto.specializations, dto.serviceType);
    const filterCheck = await this.contentFilter?.assertFieldsAllowed({
      title: dto.title,
      description: dto.description,
      providerName: dto.providerName,
      address: dto.address,
      specializations: dto.specializations,
    });
    if (this.sellerContactGate) {
      await this.sellerContactGate.assertCanPublish(userId);
    }
    await this.geoService.validateLocationPair(dto.governorateId, dto.wilayaId);

    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
    const duplicate = await this.prisma.carService.findFirst({
      where: {
        userId,
        title: dto.title,
        description: dto.description,
        serviceType: dto.serviceType,
        priceFrom: dto.priceFrom != null ? new Prisma.Decimal(dto.priceFrom) : null,
        deletedAt: null,
        createdAt: { gte: fiveMinutesAgo },
      },
    });
    if (duplicate) {
      throw new ConflictException('تم نشر إعلان مشابه جداً مؤخراً. يرجى الانتظار قليلاً.');
    }

    const item = await super.create(dto, userId);
    if (filterCheck?.flagged) {
      await this.contentFilter?.reportFlaggedContent({
        targetType: ReportTargetType.LISTING,
        targetId: item.id,
        targetModel: 'carService',
        targetOwnerId: userId,
      });
    }
    return item;
  }

  async update(id: string, userId: string, dto: UpdateServiceDto) {
    const filterCheck = await this.contentFilter?.assertFieldsAllowed({
      title: dto.title,
      description: dto.description,
      providerName: dto.providerName,
      address: dto.address,
      specializations: dto.specializations,
    });
    let nextImages: string[] | undefined;
    if (dto.images !== undefined) {
      if (!Array.isArray(dto.images)) {
        throwFieldValidationError('images', 'INVALID_FORMAT', 'قائمة الصور غير صالحة');
      }
      if (dto.images.length > MAX_IMAGES_BY_SECTION.services) {
        throwFieldValidationError(
          'images',
          'OUT_OF_RANGE',
          `لا يمكن إضافة أكثر من ${MAX_IMAGES_BY_SECTION.services} صور`,
        );
      }
      nextImages = [...dto.images];
      delete dto.images;
    }

    const existing = await this.prisma.carService.findUnique({ where: { id } });
    if (existing && existing.userId === userId) {
      // The DTO compares the two prices only when both are sent; an edit that sends one is
      // checked against the stored other one. A stranger gets the 403 from super.update instead.
      assertServicePriceRange(
        dto.priceFrom !== undefined ? dto.priceFrom : existing.priceFrom,
        dto.priceTo !== undefined ? dto.priceTo : existing.priceTo,
      );
    }
    if (existing) {
      const nextServiceType = dto.serviceType ?? existing.serviceType;
      const nextSpecs = dto.specializations ?? existing.specializations;
      if (dto.specializations !== undefined || dto.serviceType !== undefined) {
        this.assertValidSpecializations(nextSpecs, nextServiceType);
      }
      const nextGovId = dto.governorateId !== undefined ? dto.governorateId : existing.governorateId;
      const nextWilayaId = dto.wilayaId !== undefined ? dto.wilayaId : existing.wilayaId;
      if (nextGovId || nextWilayaId) {
        await this.geoService.validateLocationPair(nextGovId ?? undefined, nextWilayaId ?? undefined);
      }
    }

    const updateHooks: BaseListingUpdateHooks | undefined =
      nextImages !== undefined
        ? {
            beforeWrite: async (_tx, current) => {
              if (nextImages.length === 0 && current.status === 'ACTIVE') {
                throwFieldValidationError('images', 'REQUIRED', 'لا يمكن حذف آخر صورة لإعلان نشط');
              }
            },
            writeRelatedInTx: async (tx) => {
              await tx.carServiceImage.deleteMany({ where: { carServiceId: id } });
              if (nextImages.length > 0) {
                await tx.carServiceImage.createMany({
                  data: nextImages.map((url, index) => ({
                    carServiceId: id,
                    url,
                    order: index,
                    isPrimary: index === 0,
                  })),
                });
              }
            },
          }
        : undefined;

    const item = await super.update(id, userId, dto, updateHooks);

    if (filterCheck?.flagged) {
      await this.contentFilter?.reportFlaggedContent({
        targetType: ReportTargetType.LISTING,
        targetId: item.id,
        targetModel: 'carService',
        targetOwnerId: userId,
      });
    }
    return item;
  }

  async findAll(query: QueryServicesDto, viewerId?: string) {
    if (query.latitude && query.longitude) {
      const page = query.page ?? 1;
      const limit = Math.min(query.limit ?? 20, 50);
      const skip = (page - 1) * limit;

      const blockedIds = await this.getBlockedUserIds(viewerId);

      const queryHash = Buffer.from(JSON.stringify(query)).toString('base64url');
      const cacheKey = `${this.config.modelName}:list:${queryHash}`;
      if (blockedIds.length === 0) {
        const cached = await this.redis.get<any>(cacheKey);
        if (cached) return cached;
      }

      const radius = query.radiusKm || 10;
      const latDelta = radius / 111;
      const cosLat = Math.max(Math.abs(Math.cos((query.latitude * Math.PI) / 180)), 0.01);
      const lngDelta = radius / (111 * cosLat);

      const where = await this.buildPublicListWhere(query, blockedIds);
      where.latitude = { gte: query.latitude - latDelta, lte: query.latitude + latDelta };
      where.longitude = { gte: query.longitude - lngDelta, lte: query.longitude + lngDelta };

      // Hard cap of 500 rows (ordered deterministically by id) to bound in-memory Haversine filtering.
      const allItems = await this.model.findMany({
        where,
        take: 500,
        orderBy: { id: 'asc' },
        include: this.getListInclude(),
      });

      const withDistance = allItems.map((item: any) => {
        if (item.latitude === null || item.longitude === null || item.latitude === undefined || item.longitude === undefined) {
          return { ...item, distance: null };
        }
        const distance = this.calculateDistance(
          query.latitude!, query.longitude!,
          item.latitude, item.longitude
        );
        return { ...item, distance };
      });

      const filtered = withDistance
        .filter((item: any) => item.distance !== null && item.distance <= radius)
        .sort((a: any, b: any) => (a.distance || 0) - (b.distance || 0));

      const total = filtered.length;
      const items = filtered
        .slice(skip, skip + limit)
        .map((item: Record<string, unknown>) => stripModerationFields(item));

      const result = { items, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
      if (blockedIds.length === 0) {
        await this.redis.set(cacheKey, result, 300);
      }
      return result;
    }

    return super.findAll(query, viewerId);
  }

  async findSimilar(id: string, limit = 8, viewer?: VisibilityViewer | string | null) {
    return executeSimilarListingsQuery({
      model: 'carService',
      delegate: this.prisma.carService,
      id,
      limit,
      viewer,
      notFoundMessage: this.config.notFoundMsg,
      ownerField: 'userId',
      userBlocks: this.userBlocks,
      redis: this.redis,
      cachePrefix: this.config.modelName,
      originalSelect: {
        id: true,
        status: true,
        userId: true,
        hiddenByOwnerStatus: true,
        hiddenByModeration: true,
        deletedAt: true,
        serviceType: true,
        governorateId: true,
        priceFrom: true,
      },
      buildSearch: (original) => {
        const priceWindow = buildSimilarPriceWindow('priceFrom', original.priceFrom);
        const narrowWhere: Record<string, any> = { ...priceWindow };
        if (original.governorateId != null) {
          narrowWhere.governorateId = original.governorateId;
        }
        const hasNarrowConstraints = Object.keys(narrowWhere).length > 0;

        return {
          baseWhere: {
            status: 'ACTIVE',
            deletedAt: null,
            hiddenByOwnerStatus: false,
            hiddenByModeration: false,
            serviceType: original.serviceType,
          },
          narrowWhere,
          broaderWhere: hasNarrowConstraints ? {} : undefined,
          referencePrice: original.priceFrom,
          priceOf: (row) => row.priceFrom,
          query: {
            include: {
              user: { select: USER_SELECT_PUBLIC },
              ...LIST_FIRST_IMAGE_AND_COUNT_INCLUDE,
              governorateRef: true,
              wilayaRef: true,
            },
          },
        };
      },
    });
  }

  private calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371; // Earth's radius in km
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }

  protected buildUpdateData(dto: UpdateServiceDto): Prisma.CarServiceUncheckedUpdateInput {
    return {
      title: dto.title,
      description: dto.description,
      serviceType: dto.serviceType,
      providerType: dto.providerType,
      providerName: dto.providerName,
      specializations: dto.specializations,
      priceFrom: dto.priceFrom !== undefined ? new Prisma.Decimal(dto.priceFrom) : undefined,
      priceTo: toDecimal(dto.priceTo),
      currency: dto.currency,
      isHomeService: dto.isHomeService,
      workingHoursOpen: dto.workingHoursOpen,
      workingHoursClose: dto.workingHoursClose,
      workingDays: dto.workingDays,
      governorateId: dto.governorateId,
      wilayaId: dto.wilayaId,
      address: dto.address,
      latitude: dto.latitude,
      longitude: dto.longitude,
      whatsappEnabled: dto.whatsappEnabled,
      website: dto.website,
    };
  }

  protected buildMeiliDoc(item: any) {
    return {
      id: item.id, title: item.title, slug: item.slug, description: item.description,
      serviceType: item.serviceType, providerName: item.providerName, providerType: item.providerType,
      priceFrom: item.priceFrom ? Number(item.priceFrom) : null, currency: item.currency,
      governorateId: item.governorateId, wilayaId: item.wilayaId, isHomeService: item.isHomeService,
      status: item.status, imageUrl: item.images?.[0]?.url || null, createdAt: item.createdAt,
    };
  }

  protected async buildWhereFilter(query: QueryServicesDto): Promise<Prisma.CarServiceWhereInput> {
    const where: Prisma.CarServiceWhereInput = {};
    const and: Prisma.CarServiceWhereInput[] = [];
    const text = query.search?.trim();
    if (text) and.push(await sectionTextWhere(this.search, 'services', text, () => columnsTextWhere('services', text)));
    if (query.serviceType) where.serviceType = query.serviceType;
    if (query.providerType) where.providerType = query.providerType;
    if (query.governorateId) where.governorateId = query.governorateId;
    if (query.wilayaId) where.wilayaId = query.wilayaId;
    if (query.isHomeService !== undefined) where.isHomeService = query.isHomeService;
    if (query.userId) where.userId = query.userId;

    if (query.specializations && query.specializations.length > 0) {
      where.specializations = { hasSome: query.specializations };
    }

    if (query.isOpenNow) {
      const omanTime = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Muscat" }));
      const dayIndex = omanTime.getDay();
      const days = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
      const currentDay = days[dayIndex];
      const previousDay = days[(dayIndex + 6) % 7];
      const currentHour = omanTime.getHours().toString().padStart(2, '0');
      const currentMinute = omanTime.getMinutes().toString().padStart(2, '0');
      const currentTime = `${currentHour}:${currentMinute}`;
      const closeFieldRef = this.prisma.carService.fields.workingHoursClose;

      and.push({
        OR: [
          // Same-day window (open <= t < close, which guarantees open < close)
          {
            workingDays: { has: currentDay },
            workingHoursOpen: { lte: currentTime },
            workingHoursClose: { gt: currentTime },
          },
          // Overnight window (open > close), after opening on currentDay: t >= open
          {
            workingDays: { has: currentDay },
            workingHoursOpen: { gt: closeFieldRef, lte: currentTime },
          },
          // Overnight window (open > close), past midnight before closing: t < close on previous working day
          {
            workingDays: { has: previousDay },
            workingHoursOpen: { gt: closeFieldRef },
            workingHoursClose: { gt: currentTime },
          },
        ],
      });
    }

    if (and.length > 0) where.AND = and;
    return where;
  }
}
