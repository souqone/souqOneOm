import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  Prisma,
  OperatorType,
  EquipmentType,
  OperatorDeletionStatus,
  NotificationType,
  ReportTargetType,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateOperatorListingDto } from './dto/create-operator-listing.dto';
import { UpdateOperatorListingDto } from './dto/update-operator-listing.dto';
import { QueryOperatorListingsDto } from './dto/query-operator-listings.dto';
import { USER_SELECT, generateSlug } from '../common/utils/entity.utils';
import { GeoService } from '../locations/geo.service';
import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { isPrismaRecordNotFoundError, isPrismaUniqueError } from '../common/utils/prisma-error.util';
import { SellerContactGate } from '../common/services/seller-contact-gate.service';
import { ActiveListingsLimitService } from '../common/services/active-listings-limit.service';
import { stripDeprecatedContactFields } from '../common/utils/contact.utils';
import { toDecimal } from '../common/utils/decimal.util';
import { emptyLast } from '../common/utils/list-price.util';
import {
  assertPublicOrOwner,
  stripModerationFields,
  stripModerationFieldsIfPublic,
  VisibilityViewer,
} from '../common/public-visibility';
import { OperatorViewCounterService } from './operator-view-counter.service';
import { OperatorLiveService } from './operator-live.service';
import { UserBlocksService } from '../moderation/user-blocks.service';
import { ContentFilterService } from '../moderation/content-filter.service';
import { SearchService } from '../search/search.service';
import { operatorsTextWhere, sectionTextWhere } from '../search/search-text';
import { StoredFilesService } from '../stored-files/stored-files.service';
import { addressesAmong } from '../common/utils/image-url.validator';
import {
  operatorDeletionPendingConflict,
  operatorProfileCooldownConflict,
  operatorProfileExistsConflict,
  slugTakenConflict,
  staleVersionConflict,
} from '../common/errors/listing-conflicts';
import { assertFormRules } from '../common/form-rules/form-rules';
import { OPERATOR_RULES } from '../common/form-rules/operator.rules';
import { createOnce, type ClaimSave } from '../common/save-operation/create-once';

const SORTS_AN_OPERATOR_MAY_LACK: ReadonlySet<QueryOperatorListingsDto['sortBy']> = new Set([
  'dailyRate',
  'hourlyRate',
  'experienceYears',
]);

const OPERATOR_INCLUDE = {
  user: { select: USER_SELECT },
  governorateRef: true,
  wilayaRef: true,
} as const;

/** The uploaded files an operator card shows: the portrait and the pictured licences. */
const picturesOn = (card: { profileImageUrl: string | null; certifications: string[] }): string[] =>
  [card.profileImageUrl, ...addressesAmong(card.certifications)].filter((url) => url !== null);

@Injectable()
export class OperatorsService {
  constructor(
    private readonly geoService: GeoService,
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    private readonly sellerContactGate: SellerContactGate,
    private readonly activeListingsLimitService: ActiveListingsLimitService,
    private readonly viewCounterService: OperatorViewCounterService,
    private readonly operatorLive: OperatorLiveService,
    private readonly storedFiles: StoredFilesService,
    @Optional() private readonly userBlocks?: UserBlocksService,
    @Optional() private readonly contentFilter?: ContentFilterService,
    @Optional() private readonly search?: SearchService,
  ) {}

  async create(dto: CreateOperatorListingDto, userId: string) {
    return createOnce(
      this.prisma,
      { userId, entityType: ENTITY_TYPES.OPERATOR_LISTING, operationId: dto.operationId },
      {
        create: (claim) => this.createListing(dto, userId, claim),
        load: (id) => this.prisma.operatorListing.findUniqueOrThrow({ where: { id }, include: OPERATOR_INCLUDE }),
      },
    );
  }

  private async createListing(dto: CreateOperatorListingDto, userId: string, claim: ClaimSave) {
    const filterCheck = await this.contentFilter?.assertFieldsAllowed({
      title: dto.title,
      description: dto.description,
      specializations: dto.specializations,
      certifications: dto.certifications,
    });
    await this.sellerContactGate.assertCanPublish(userId);
    const cleanDto = stripDeprecatedContactFields(dto);
    const existing = await this.prisma.operatorListing.findFirst({ where: { userId } });
    if (existing) {
      throw operatorProfileExistsConflict();
    }

    const recentApproved = await this.prisma.operatorDeletionRequest.findFirst({
      where: { userId, status: OperatorDeletionStatus.APPROVED },
      orderBy: { reviewedAt: 'desc' },
    });
    if (recentApproved?.reviewedAt) {
      const elapsed = Date.now() - recentApproved.reviewedAt.getTime();
      if (elapsed < 72 * 60 * 60 * 1000) {
        throw operatorProfileCooldownConflict();
      }
    }

    await this.storedFiles.assertCanAttach(userId, 'profileImageUrl', cleanDto.profileImageUrl ? [cleanDto.profileImageUrl] : []);
    await this.storedFiles.assertCanAttach(userId, 'certifications', addressesAmong(cleanDto.certifications));
    await this.geoService.validateLocationPair(cleanDto.governorateId, cleanDto.wilayaId);

    let item;
    try {
      item = await this.prisma.$transaction(async (tx) => {
        await this.activeListingsLimitService.assertWithinLimit(userId, tx, 'operators');
        const createdItem = await tx.operatorListing.create({
          data: {
            title: cleanDto.title,
            slug: generateSlug(cleanDto.title),
            description: cleanDto.description,
            operatorType: cleanDto.operatorType as OperatorType,
            specializations: cleanDto.specializations ?? [],
            experienceYears: cleanDto.experienceYears,
            equipmentTypes: (cleanDto.equipmentTypes ?? []) as EquipmentType[],
            certifications: cleanDto.certifications ?? [],
            dailyRate: cleanDto.dailyRate != null ? new Prisma.Decimal(cleanDto.dailyRate) : null,
            hourlyRate: cleanDto.hourlyRate != null ? new Prisma.Decimal(cleanDto.hourlyRate) : null,
            currency: cleanDto.currency ?? 'OMR',
            isPriceNegotiable: cleanDto.isPriceNegotiable ?? false,
            profileImageUrl: cleanDto.profileImageUrl ?? null,
            governorateId: cleanDto.governorateId,
            wilayaId: cleanDto.wilayaId,
            latitude: cleanDto.latitude,
            longitude: cleanDto.longitude,
            whatsappEnabled: cleanDto.whatsappEnabled ?? false,
            userId,
          },
          include: OPERATOR_INCLUDE,
        });

        await tx.outboxEvent.create({
          data: {
            entityType: ENTITY_TYPES.OPERATOR_LISTING,
            entityId: createdItem.id,
            action: 'UPSERT',
          },
        });

        await claim(tx, createdItem.id);

        return createdItem;
      });
    } catch (err) {
      if (isPrismaUniqueError(err, 'userId')) {
        throw operatorProfileExistsConflict();
      }
      if (isPrismaUniqueError(err, 'slug')) {
        throw slugTakenConflict();
      }
      throw err;
    }

    if (filterCheck?.flagged) {
      await this.contentFilter?.reportFlaggedContent({
        targetType: ReportTargetType.LISTING,
        targetId: item.id,
        targetModel: 'operatorListing',
        targetOwnerId: userId,
      });
    }

    return item;
  }

  async findAll(q: QueryOperatorListingsDto, viewerId?: string) {
    const page = q.page ?? 1;
    const limit = Math.min(q.limit ?? 20, 50);
    const blockedIds = viewerId
      ? (await this.userBlocks?.getBlockedIdsByBlocker(viewerId)) ?? []
      : [];
    const where: Prisma.OperatorListingWhereInput = { status: 'ACTIVE', hiddenByOwnerStatus: false, hiddenByModeration: false };
    const and: Prisma.OperatorListingWhereInput[] = [];
    if (blockedIds.length > 0) and.push({ userId: { notIn: blockedIds } });
    const text = q.search?.trim();
    if (text) and.push(await this.textWhere(text));
    if (and.length > 0) where.AND = and;
    if (q.operatorType) where.operatorType = q.operatorType;
    if (q.equipmentType) where.equipmentTypes = { has: q.equipmentType };
    if (q.isPriceNegotiable === true) where.isPriceNegotiable = true;
    if (q.availableNow === true) where.isAvailableForWork = true;
    if (q.governorateId) where.governorateId = q.governorateId;
    if (q.wilayaId) where.wilayaId = q.wilayaId;
    if (q.userId) where.userId = q.userId;

    if (q.minDailyRate !== undefined || q.maxDailyRate !== undefined) {
      where.dailyRate = {
        ...(q.minDailyRate !== undefined ? { gte: new Prisma.Decimal(q.minDailyRate) } : {}),
        ...(q.maxDailyRate !== undefined ? { lte: new Prisma.Decimal(q.maxDailyRate) } : {}),
      };
    }

    if (q.minHourlyRate !== undefined || q.maxHourlyRate !== undefined) {
      where.hourlyRate = {
        ...(q.minHourlyRate !== undefined ? { gte: new Prisma.Decimal(q.minHourlyRate) } : {}),
        ...(q.maxHourlyRate !== undefined ? { lte: new Prisma.Decimal(q.maxHourlyRate) } : {}),
      };
    }

    if (q.minExperienceYears !== undefined || q.maxExperienceYears !== undefined) {
      where.experienceYears = {
        ...(q.minExperienceYears !== undefined ? { gte: q.minExperienceYears } : {}),
        ...(q.maxExperienceYears !== undefined ? { lte: q.maxExperienceYears } : {}),
      };
    }

    const sortBy = q.sortBy ?? 'createdAt';
    const direction = q.sortOrder ?? 'desc';
    // Available operators come first under every sort; the id keeps pages stable on ties.
    const orderBy: Prisma.OperatorListingOrderByWithRelationInput[] = [
      { isAvailableForWork: 'desc' },
      { [sortBy]: SORTS_AN_OPERATOR_MAY_LACK.has(sortBy) ? emptyLast(direction) : direction },
      { id: 'desc' },
    ];

    const [items, total] = await this.prisma.$transaction([
      this.prisma.operatorListing.findMany({
        where,
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
        include: {
          user: { select: USER_SELECT },
          governorateRef: true,
          wilayaRef: true,
        },
      }),
      this.prisma.operatorListing.count({ where }),
    ]);
    return { items: await this.asCards(items), meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }

  /** The rows of a list: no moderation notes, with what changes without the listing changing. */
  private async asCards<T extends Record<string, unknown> & { userId: string }>(items: T[]) {
    const live = await this.operatorLive.read(items.map((item) => item.userId));
    return items.map((item) => ({ ...stripModerationFields(item), ...live.get(item.userId) }));
  }

  private textWhere(text: string): Promise<Prisma.OperatorListingWhereInput> {
    return sectionTextWhere(this.search, 'operators', text, () => operatorsTextWhere(text));
  }

  async findOne(id: string, viewer?: VisibilityViewer | string | null, ip?: string) {
    const item = await this.prisma.operatorListing.findUnique({
      where: { id },
      include: {
        user: { select: USER_SELECT },
        governorateRef: true,
        wilayaRef: true,
      },
    });
    if (!item) throw new NotFoundException('إعلان المشغل غير موجود');
    assertPublicOrOwner('operatorListing', item, item.userId, viewer, 'إعلان المشغل غير موجود');

    const viewerId = typeof viewer === 'string' ? viewer : viewer?.sub;

    this.viewCounterService.recordView({
      listingId: item.id,
      ownerId: item.userId,
      status: item.status,
      hiddenByOwnerStatus: item.hiddenByOwnerStatus,
      viewerId,
      viewerIp: ip,
    }).catch(() => {});

    const live = (await this.operatorLive.read([item.userId])).get(item.userId);

    let pendingDeletionRequest = null;
    if (viewerId && item.userId === viewerId) {
      const pendingRequest = await this.prisma.operatorDeletionRequest.findFirst({
        where: { operatorListingId: item.id, status: OperatorDeletionStatus.PENDING },
        select: { id: true, createdAt: true, status: true },
      });
      pendingDeletionRequest = pendingRequest ?? null;
      return {
        ...item,
        ...live,
        pendingDeletionRequest,
      };
    }

    return {
      ...stripModerationFieldsIfPublic(item as unknown as Record<string, unknown>, item.userId, viewer),
      ...live,
    };
  }

  async my(userId: string) {
    const listings = await this.prisma.operatorListing.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      include: {
        governorateRef: true,
        wilayaRef: true,
      },
    });
    if (listings.length === 0) return [];
    const live = (await this.operatorLive.read([userId])).get(userId);

    return Promise.all(
      listings.map(async (listing) => {
        const pendingRequest = await this.prisma.operatorDeletionRequest.findFirst({
          where: { operatorListingId: listing.id, status: OperatorDeletionStatus.PENDING },
          select: { id: true, createdAt: true, status: true },
        });
        return {
          ...listing,
          ...live,
          pendingDeletionRequest: pendingRequest ?? null,
        };
      })
    );
  }

  async update(id: string, userId: string, dto: UpdateOperatorListingDto) {
    const filterCheck = await this.contentFilter?.assertFieldsAllowed({
      title: dto.title,
      description: dto.description,
      specializations: dto.specializations,
      certifications: dto.certifications,
    });
    const item = await this.prisma.operatorListing.findUnique({ where: { id } });
    if (!item) throw new NotFoundException('إعلان المشغل غير موجود');
    if (item.userId !== userId) throw new ForbiddenException('لا يمكنك تعديل إعلان غيرك');
    // Fail fast on a stale copy; the guarded write below still settles a race.
    if (dto.version != null && dto.version !== item.version) throw staleVersionConflict();

    const cleanDto = stripDeprecatedContactFields(dto);
    await this.storedFiles.assertCanAttach(userId, 'profileImageUrl', dto.profileImageUrl ? [dto.profileImageUrl] : []);
    await this.storedFiles.assertCanAttach(userId, 'certifications', addressesAmong(dto.certifications));

    if (cleanDto.governorateId || cleanDto.wilayaId) {
      const targetGov = cleanDto.governorateId ?? item.governorateId;
      const targetWilaya = cleanDto.wilayaId ?? item.wilayaId;
      if (targetGov && targetWilaya) {
        await this.geoService.validateLocationPair(targetGov, targetWilaya);
      }
    }

    const dailyRate = dto.dailyRate !== undefined ? dto.dailyRate : item.dailyRate;
    const hourlyRate = dto.hourlyRate !== undefined ? dto.hourlyRate : item.hourlyRate;
    if (dto.dailyRate === null || dto.hourlyRate === null) {
      assertFormRules(OPERATOR_RULES, { dailyRate, hourlyRate });
    }

    const data: Prisma.OperatorListingUncheckedUpdateInput = {
      title: dto.title,
      description: dto.description,
      operatorType: dto.operatorType,
      specializations: dto.specializations,
      experienceYears: dto.experienceYears,
      equipmentTypes: dto.equipmentTypes,
      certifications: dto.certifications,
      dailyRate: toDecimal(dto.dailyRate),
      hourlyRate: toDecimal(dto.hourlyRate),
      currency: dto.currency,
      isPriceNegotiable: dto.isPriceNegotiable,
      profileImageUrl: dto.profileImageUrl,
      governorateId: dto.governorateId,
      wilayaId: dto.wilayaId,
      latitude: dto.latitude,
      longitude: dto.longitude,
      whatsappEnabled: dto.whatsappEnabled,
      version: { increment: 1 },
    };

    const updated = await this.writeEdit(id, dto.version, data);
    const kept = new Set(picturesOn(updated));
    await this.storedFiles.deleteAllUnreferenced(picturesOn(item).filter((url) => !kept.has(url)));

    if (filterCheck?.flagged) {
      await this.contentFilter?.reportFlaggedContent({
        targetType: ReportTargetType.LISTING,
        targetId: updated.id,
        targetModel: 'operatorListing',
        targetOwnerId: userId,
      });
    }

    return updated;
  }

  /** Writes an edit, unless the row moved on from the version it was made from. */
  private async writeEdit(id: string, version: number | undefined, data: Prisma.OperatorListingUncheckedUpdateInput) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const res = await tx.operatorListing.update({
          where: { id, ...(version != null && { version }) },
          data,
          include: OPERATOR_INCLUDE,
        });

        await tx.outboxEvent.create({
          data: {
            entityType: ENTITY_TYPES.OPERATOR_LISTING,
            entityId: res.id,
            action: 'UPSERT',
          },
        });

        return res;
      });
    } catch (err) {
      if (isPrismaRecordNotFoundError(err)) throw staleVersionConflict();
      throw err;
    }
  }

  async setAvailability(id: string, userId: string, isAvailableForWork: boolean) {
    const item = await this.prisma.operatorListing.findUnique({ where: { id } });
    if (!item) throw new NotFoundException('إعلان المشغل غير موجود');
    if (item.userId !== userId) throw new ForbiddenException('لا يمكنك تعديل إعلان غيرك');

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.operatorListing.update({
        where: { id },
        data: { isAvailableForWork },
        include: {
          user: { select: USER_SELECT },
          governorateRef: true,
          wilayaRef: true,
        },
      });
      await tx.outboxEvent.create({
        data: { entityType: ENTITY_TYPES.OPERATOR_LISTING, entityId: updated.id, action: 'UPSERT' },
      });
      return updated;
    });
  }

  async requestDeletion(id: string, userId: string, reason?: string) {
    const item = await this.prisma.operatorListing.findUnique({ where: { id } });
    if (!item) throw new NotFoundException('إعلان المشغل غير موجود');
    if (item.userId !== userId) throw new ForbiddenException('لا يمكنك حذف إعلان غيرك');

    const pending = await this.prisma.operatorDeletionRequest.findFirst({
      where: {
        operatorListingId: id,
        status: OperatorDeletionStatus.PENDING,
      },
    });
    if (pending) {
      throw operatorDeletionPendingConflict();
    }

    const request = await this.prisma.operatorDeletionRequest.create({
      data: {
        operatorListingId: id,
        userId,
        reason: reason ?? null,
        status: OperatorDeletionStatus.PENDING,
      },
    });

    return {
      message: 'تم تقديم طلب الحذف بنجاح وهو قيد مراجعة الإدارة',
      request,
    };
  }

  async cancelDeletionRequest(requestId: string, userId: string) {
    const request = await this.prisma.operatorDeletionRequest.findUnique({
      where: { id: requestId },
    });
    if (!request) {
      throw new NotFoundException('طلب الحذف غير موجود');
    }
    if (request.userId !== userId) {
      throw new ForbiddenException('لا يمكنك إلغاء طلب حذف لا يخصك');
    }
    if (request.status !== OperatorDeletionStatus.PENDING) {
      throw new BadRequestException('لا يمكن إلغاء طلب تم البت فيه بالفعل أو تم إلغاؤه');
    }

    const elapsedMs = Date.now() - request.createdAt.getTime();
    const twentyFourHoursMs = 24 * 60 * 60 * 1000;
    if (elapsedMs > twentyFourHoursMs) {
      throw new BadRequestException('انتهت مهلة إلغاء طلب الحذف (24 ساعة)، الطلب قيد مراجعة الإدارة الآن');
    }

    return this.prisma.operatorDeletionRequest.update({
      where: { id: requestId },
      data: {
        status: OperatorDeletionStatus.CANCELLED,
        cancelledAt: new Date(),
      },
    });
  }

  async adminListDeletionRequests(status?: OperatorDeletionStatus, page = 1, limit = 20) {
    const safeLimit = Math.min(limit, 50);
    const where: Prisma.OperatorDeletionRequestWhereInput = status ? { status } : {};

    const [items, total] = await this.prisma.$transaction([
      this.prisma.operatorDeletionRequest.findMany({
        where,
        skip: (page - 1) * safeLimit,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
        include: {
          operatorListing: {
            include: {
              user: { select: USER_SELECT },
              governorateRef: true,
              wilayaRef: true,
            },
          },
        },
      }),
      this.prisma.operatorDeletionRequest.count({ where }),
    ]);

    return {
      items,
      meta: {
        total,
        page,
        limit: safeLimit,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async adminReviewDeletion(
    requestId: string,
    adminId: string,
    decision: 'APPROVED' | 'REJECTED',
    rejectionReason?: string,
  ) {
    const request = await this.prisma.operatorDeletionRequest.findUnique({
      where: { id: requestId },
    });
    if (!request) {
      throw new NotFoundException('طلب الحذف غير موجود');
    }
    if (request.status !== OperatorDeletionStatus.PENDING) {
      throw new BadRequestException('هذا الطلب تم البت فيه بالفعل أو تم إلغاؤه');
    }

    const targetListingId = request.operatorListingId;

    if (decision === 'APPROVED') {
      await this.prisma.$transaction(async (tx) => {
        await tx.operatorDeletionRequest.update({
          where: { id: requestId },
          data: {
            status: OperatorDeletionStatus.APPROVED,
            reviewedBy: adminId,
            reviewedAt: new Date(),
          },
        });

        if (targetListingId) {
          await tx.operatorListing.delete({
            where: { id: targetListingId },
          });

          await tx.outboxEvent.create({
            data: {
              entityType: ENTITY_TYPES.OPERATOR_LISTING,
              entityId: targetListingId,
              action: 'DELETE',
            },
          });
        }
      });

      if (targetListingId) {
        await this.prisma.cleanupPolymorphicOrphans('OPERATOR_LISTING', targetListingId);
      }

      await this.notificationsService.create({
        type: NotificationType.OPERATOR_DELETION_APPROVED,
        title: 'تمت الموافقة على طلب الحذف',
        body: 'تمت الموافقة على حذف إعلان المشغل الخاص بك وحذفه بنجاح',
        userId: request.userId,
        data: { operatorListingId: targetListingId ?? undefined },
      });

      return { success: true, status: OperatorDeletionStatus.APPROVED };
    }

    if (decision === 'REJECTED') {
      const updated = await this.prisma.operatorDeletionRequest.update({
        where: { id: requestId },
        data: {
          status: OperatorDeletionStatus.REJECTED,
          reviewedBy: adminId,
          reviewedAt: new Date(),
          rejectionReason: rejectionReason ?? null,
        },
      });

      await this.notificationsService.create({
        type: NotificationType.OPERATOR_DELETION_REJECTED,
        title: 'تم رفض طلب الحذف',
        body: rejectionReason
          ? `تم رفض طلب حذف إعلان المشغل: ${rejectionReason}`
          : 'تم رفض طلب حذف إعلان المشغل الخاص بك من قبل الإدارة',
        userId: request.userId,
        data: {
          operatorListingId: targetListingId ?? undefined,
          rejectionReason: rejectionReason ?? null,
        },
      });

      return updated;
    }

    throw new BadRequestException('قرار غير صالح');
  }
}
