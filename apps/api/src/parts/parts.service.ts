import {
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
import { countsAsView } from '../common/utils/view-count.helper';
import { MyPartsQueryDto, myListingsFilterWhere } from '../common/dto/my-listings-query.dto';
import { PartMakesNormalizer } from './part-makes.normalizer';
import { SearchService } from '../search/search.service';
import { partsTextWhere, sectionTextWhere } from '../search/search-text';
import { assertSectionDealType, MAX_IMAGES_BY_SECTION } from '../common/options';
import { assertOwnerCanEdit } from '../common/listing-status/owner-status-policy';
import { executeOwnerStatusCommand } from '../common/listing-status/owner-status-write';
import { StoredFilesService } from '../stored-files/stored-files.service';
import { duplicateListingConflict, staleVersionConflict } from '../common/errors/listing-conflicts';
import { assertFormRules } from '../common/form-rules/form-rules';
import { PART_RULES } from '../common/form-rules/part.rules';
import { createOnce, type ClaimSave } from '../common/save-operation/create-once';
import { replaceListingImages } from '../common/listing-images/replace-listing-images';

const CREATE_INCLUDE = {
  seller: { select: { id: true, username: true, displayName: true, avatarUrl: true, phone: true } },
  images: true,
  governorateRef: true,
  wilayaRef: true,
} as const;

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
    private readonly storedFiles: StoredFilesService,
    private readonly redis?: RedisService,
    @Optional() private readonly userBlocks?: UserBlocksService,
    @Optional() private readonly contentFilter?: ContentFilterService,
    @Optional() private readonly search?: SearchService,
  ) {}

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
    return createOnce(
      this.prisma,
      { userId: sellerId, entityType: ENTITY_TYPES.SPARE_PART, operationId: dto.operationId },
      {
        create: (claim) => this.createListing(dto, sellerId, claim),
        load: (id) => this.prisma.sparePart.findUniqueOrThrow({ where: { id }, include: CREATE_INCLUDE }),
      },
    );
  }

  private async createListing(dto: CreatePartDto, sellerId: string, claim: ClaimSave) {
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
    assertFormRules(PART_RULES, {
      yearFrom: cleanDto.yearFrom,
      yearTo: cleanDto.yearTo,
      hasWarranty: cleanDto.hasWarranty,
      warrantyDuration: cleanDto.warrantyDuration,
    });
    assertListingHasImagesForCreate('parts', cleanDto.images, cleanDto.dealType);
    if (cleanDto.images && cleanDto.images.length > MAX_IMAGES_BY_SECTION.parts) {
      throwFieldValidationError(
        'images',
        'OUT_OF_RANGE',
        `لا يمكن تجاوز ${MAX_IMAGES_BY_SECTION.parts} صور`,
      );
    }
    await this.storedFiles.assertCanAttach(sellerId, 'images', cleanDto.images ?? []);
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
      throw duplicateListingConflict();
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
          warrantyDuration: dto.hasWarranty ? dto.warrantyDuration : undefined,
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
        include: CREATE_INCLUDE,
      });

      await tx.outboxEvent.create({
        data: {
          entityType: ENTITY_TYPES.SPARE_PART,
          entityId: createdPart.id,
          action: 'UPSERT',
        },
      });

      await claim(tx, createdPart.id);

      return createdPart;
    });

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
    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 20, 50);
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
    if (query.governorateId) where.governorateId = query.governorateId;
    if (query.wilayaId) where.wilayaId = query.wilayaId;
    if (query.sellerId) where.sellerId = query.sellerId;
    if (query.hasWarranty !== undefined) where.hasWarranty = query.hasWarranty;
    if (query.compatibleVehicleType) where.compatibleVehicleTypes = { has: query.compatibleVehicleType };
    if (query.partNumber) where.partNumber = { contains: query.partNumber, mode: 'insensitive' };
    if (query.isOriginal !== undefined) where.isOriginal = query.isOriginal;
    if (query.minPrice || query.maxPrice) {
      where.price = {};
      if (query.minPrice) where.price.gte = new Prisma.Decimal(query.minPrice);
      if (query.maxPrice) where.price.lte = new Prisma.Decimal(query.maxPrice);
    }

    const orderBy: Prisma.SparePartOrderByWithRelationInput = {
      [query.sortBy ?? 'createdAt']: query.sortOrder ?? 'desc',
    };

    const [items, total] = await Promise.all([
      this.prisma.sparePart.findMany({
        where,
        skip,
        take: limit,
        // The id keeps pages stable on ties.
        orderBy: [orderBy, { id: 'desc' }],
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

  private textWhere(text: string): Promise<Prisma.SparePartWhereInput> {
    return sectionTextWhere(this.search, 'parts', text, () => partsTextWhere(text, this.partMakesNormalizer));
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

    if (await countsAsView(this.redis, ENTITY_TYPES.SPARE_PART, id, { ownerId: part.sellerId, viewer, ip })) {
      await this.prisma.sparePart.update({ where: { id }, data: { viewCount: { increment: 1 } } });
    }
    return stripModerationFieldsIfPublic(part as unknown as Record<string, unknown>, part.sellerId, viewer);
  }

  /** Every part as an array, or one page of them when the caller asks for a page or a size. */
  async myParts(userId: string, { page, limit, ...filter }: MyPartsQueryDto = {}) {
    const where: Prisma.SparePartWhereInput = { sellerId: userId, deletedAt: null, ...myListingsFilterWhere(filter) };
    const query = {
      where,
      // The id keeps pages stable on ties.
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        ...LIST_FIRST_IMAGE_AND_COUNT_INCLUDE,
        governorateRef: true,
        wilayaRef: true,
      },
    } satisfies Prisma.SparePartFindManyArgs;
    if (page === undefined && limit === undefined) return this.prisma.sparePart.findMany(query);

    const current = page ?? 1;
    const take = limit ?? 20;
    const [items, total] = await Promise.all([
      this.prisma.sparePart.findMany({ ...query, skip: (current - 1) * take, take }),
      this.prisma.sparePart.count({ where }),
    ]);
    return { items, meta: { total, page: current, limit: take, totalPages: Math.ceil(total / take) } };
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
    assertOwnerCanEdit(part.status);
    await this.storedFiles.assertCanAttach(userId, 'images', dto.images ?? []);

    const cleanDto = stripDeprecatedContactFields(dto);

    const nextGovId = cleanDto.governorateId !== undefined ? cleanDto.governorateId : part.governorateId;
    const nextWilayaId = cleanDto.wilayaId !== undefined ? cleanDto.wilayaId : part.wilayaId;
    if (nextGovId || nextWilayaId) {
      await this.geoService.validateLocationPair(nextGovId ?? undefined, nextWilayaId ?? undefined);
    }

    const effectiveDealType = dto.dealType ?? part.dealType;
    assertSectionDealType('parts', effectiveDealType);
    const effectiveYearFrom = dto.yearFrom !== undefined ? dto.yearFrom : part.yearFrom;
    const effectiveYearTo = dto.yearTo !== undefined ? dto.yearTo : part.yearTo;
    // An edit that leaves the warranty alone is not asked about it, so older ads stay editable.
    const touchesWarranty = dto.hasWarranty !== undefined || dto.warrantyDuration !== undefined;
    const hasWarranty = dto.hasWarranty ?? part.hasWarranty;
    assertFormRules(PART_RULES, {
      yearFrom: effectiveYearFrom,
      yearTo: effectiveYearTo,
      ...(touchesWarranty && {
        hasWarranty,
        warrantyDuration: dto.warrantyDuration !== undefined ? dto.warrantyDuration : part.warrantyDuration,
      }),
    });
    const compatibleMakes = dto.compatibleMakes && (await this.partMakesNormalizer.normalize(dto.compatibleMakes));

    if (dto.version != null && part.version !== dto.version) {
      throw staleVersionConflict();
    }

    const data: Prisma.SparePartUncheckedUpdateInput = {
      title: dto.title,
      description: dto.description,
      partCategory: dto.partCategory,
      dealType: dto.dealType,
      condition: dto.condition,
      partNumber: dto.partNumber,
      compatibleMakes,
      compatibleModels: dto.compatibleModels,
      yearFrom: dto.yearFrom,
      yearTo: dto.yearTo,
      isOriginal: dto.isOriginal,
      price: dto.price !== undefined ? new Prisma.Decimal(dto.price) : undefined,
      currency: dto.currency,
      isPriceNegotiable: dto.isPriceNegotiable,
      governorateId: dto.governorateId,
      wilayaId: dto.wilayaId,
      latitude: dto.latitude,
      longitude: dto.longitude,
      whatsappEnabled: dto.whatsappEnabled,
      hasWarranty: dto.hasWarranty,
      // A warranty that is off has no length: the app omits it, which would keep the stored one.
      warrantyDuration: touchesWarranty && !hasWarranty ? null : dto.warrantyDuration,
      quantity: dto.quantity,
      compatibleVehicleTypes: dto.compatibleVehicleTypes,
      version: { increment: 1 },
    };

    // The status in the filter stops an edit that races a mark-sold from reaching the sold part.
    const whereClause: Prisma.SparePartWhereUniqueInput = {
      id,
      status: part.status,
      deletedAt: null,
      ...(dto.version != null && { version: dto.version }),
    };

    let updated;
    let droppedImages: string[] = [];
    try {
      updated = await this.prisma.$transaction(async (tx) => {
        if (dto.dealType !== undefined || dto.images) {
          await lockListingRow(tx, 'parts', id);
          const locked = await tx.sparePart.findUnique({
            where: { id },
            select: { status: true, dealType: true },
          });
          if (!locked) {
            throw new NotFoundException('قطعة الغيار غير موجودة');
          }
          if (dto.images) {
            droppedImages = await replaceListingImages(tx, 'parts', id, dto.images);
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
        throw staleVersionConflict();
      }
      throw e;
    }

    await Promise.all(droppedImages.map((url) => this.storedFiles.deleteIfUnreferenced(url)));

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
