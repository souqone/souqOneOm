import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { assertOpenForContact, isEntityPubliclyVisible } from '../common/public-visibility';
import { VisibilityPrismaDelegateName } from '../common/constants/owner-visibility.registry';
import { ENTITY_TYPES } from '../common/constants/entity-types.constants';

export interface ContactTarget {
  ownerId: string;
  whatsappEnabled: boolean;
}

export interface ContactRegistryEntry {
  entityType: string;
  loadTarget: (prisma: PrismaService, entityId: string, viewerId?: string) => Promise<ContactTarget>;
}

/** A listing gives its contact details while the public sees it and it is still on offer. */
function openListing<T extends { status: string }>(
  model: VisibilityPrismaDelegateName,
  listing: T | null,
  notFoundMessage: string,
): T {
  if (!listing || !isEntityPubliclyVisible(model, listing)) {
    throw new NotFoundException(notFoundMessage);
  }
  assertOpenForContact(model, listing);
  return listing;
}

export const CONTACT_REGISTRY: Record<string, ContactRegistryEntry> = {
  [ENTITY_TYPES.LISTING]: {
    entityType: ENTITY_TYPES.LISTING,
    loadTarget: async (prisma, entityId) => {
      const listing = await prisma.listing.findUnique({
        where: { id: entityId },
        select: { id: true, sellerId: true, status: true, whatsappEnabled: true, hiddenByOwnerStatus: true, hiddenByModeration: true },
      });
      const open = openListing('listing', listing, 'الإعلان غير موجود');
      return { ownerId: open.sellerId, whatsappEnabled: open.whatsappEnabled };
    },
  },

  [ENTITY_TYPES.BUS_LISTING]: {
    entityType: ENTITY_TYPES.BUS_LISTING,
    loadTarget: async (prisma, entityId) => {
      const bus = await prisma.busListing.findFirst({
        where: { id: entityId, deletedAt: null },
        select: { id: true, userId: true, status: true, whatsappEnabled: true, hiddenByOwnerStatus: true, hiddenByModeration: true, deletedAt: true },
      });
      const open = openListing('busListing', bus, 'الإعلان غير موجود');
      return { ownerId: open.userId, whatsappEnabled: open.whatsappEnabled };
    },
  },

  [ENTITY_TYPES.EQUIPMENT_LISTING]: {
    entityType: ENTITY_TYPES.EQUIPMENT_LISTING,
    loadTarget: async (prisma, entityId) => {
      const item = await prisma.equipmentListing.findFirst({
        where: { id: entityId, deletedAt: null },
        select: { id: true, userId: true, status: true, whatsappEnabled: true, hiddenByOwnerStatus: true, hiddenByModeration: true, deletedAt: true },
      });
      const open = openListing('equipmentListing', item, 'المعدة غير موجودة');
      return { ownerId: open.userId, whatsappEnabled: open.whatsappEnabled };
    },
  },

  [ENTITY_TYPES.OPERATOR_LISTING]: {
    entityType: ENTITY_TYPES.OPERATOR_LISTING,
    loadTarget: async (prisma, entityId) => {
      const item = await prisma.operatorListing.findUnique({
        where: { id: entityId },
        select: { id: true, userId: true, status: true, whatsappEnabled: true, hiddenByOwnerStatus: true, hiddenByModeration: true },
      });
      const open = openListing('operatorListing', item, 'إعلان المشغل غير موجود');
      return { ownerId: open.userId, whatsappEnabled: open.whatsappEnabled };
    },
  },

  [ENTITY_TYPES.SPARE_PART]: {
    entityType: ENTITY_TYPES.SPARE_PART,
    loadTarget: async (prisma, entityId) => {
      const item = await prisma.sparePart.findUnique({
        where: { id: entityId },
        select: { id: true, sellerId: true, status: true, whatsappEnabled: true, hiddenByOwnerStatus: true, hiddenByModeration: true, deletedAt: true },
      });
      const open = openListing('sparePart', item, 'قطعة الغيار غير موجودة');
      return { ownerId: open.sellerId, whatsappEnabled: open.whatsappEnabled };
    },
  },

  [ENTITY_TYPES.CAR_SERVICE]: {
    entityType: ENTITY_TYPES.CAR_SERVICE,
    loadTarget: async (prisma, entityId) => {
      const item = await prisma.carService.findUnique({
        where: { id: entityId },
        select: { id: true, userId: true, status: true, whatsappEnabled: true, hiddenByOwnerStatus: true, hiddenByModeration: true, deletedAt: true },
      });
      const open = openListing('carService', item, 'الخدمة غير موجودة');
      return { ownerId: open.userId, whatsappEnabled: open.whatsappEnabled };
    },
  },

  [ENTITY_TYPES.DRIVER_JOB]: {
    entityType: ENTITY_TYPES.DRIVER_JOB,
    loadTarget: async (prisma, entityId) => {
      const job = await prisma.driverJob.findFirst({
        where: { OR: [{ id: entityId }, { slug: entityId }] },
        select: { id: true, userId: true, status: true, whatsappEnabled: true, hiddenByOwnerStatus: true },
      });
      if (!job) throw new NotFoundException('الوظيفة غير موجودة');
      if (job.status !== 'ACTIVE' || !isEntityPubliclyVisible('driverJob', job)) {
        throw new NotFoundException('الوظيفة غير موجودة');
      }
      return { ownerId: job.userId, whatsappEnabled: job.whatsappEnabled };
    },
  },

  [ENTITY_TYPES.JOB]: {
    entityType: ENTITY_TYPES.JOB,
    loadTarget: async (prisma, entityId, viewerId) => {
      return CONTACT_REGISTRY[ENTITY_TYPES.DRIVER_JOB].loadTarget(prisma, entityId, viewerId);
    },
  },

  [ENTITY_TYPES.DRIVER_PROFILE]: {
    entityType: ENTITY_TYPES.DRIVER_PROFILE,
    loadTarget: async (prisma, entityId) => {
      const profile = await prisma.driverProfile.findUnique({
        where: { id: entityId },
        select: { id: true, userId: true, whatsappEnabled: true, hiddenByOwnerStatus: true },
      });
      if (!profile || !isEntityPubliclyVisible('driverProfile', profile)) {
        throw new NotFoundException('بروفايل السائق غير موجود');
      }
      return { ownerId: profile.userId, whatsappEnabled: profile.whatsappEnabled };
    },
  },

  [ENTITY_TYPES.EMPLOYER_PROFILE]: {
    entityType: ENTITY_TYPES.EMPLOYER_PROFILE,
    loadTarget: async (prisma, entityId) => {
      const profile = await prisma.employerProfile.findUnique({
        where: { id: entityId },
        select: { id: true, userId: true, whatsappEnabled: true, hiddenByOwnerStatus: true },
      });
      if (!profile || !isEntityPubliclyVisible('employerProfile', profile)) {
        throw new NotFoundException('بروفايل صاحب العمل غير موجود');
      }
      return { ownerId: profile.userId, whatsappEnabled: profile.whatsappEnabled };
    },
  },

  [ENTITY_TYPES.CARRIER_PROFILE]: {
    entityType: ENTITY_TYPES.CARRIER_PROFILE,
    loadTarget: async (prisma, entityId) => {
      const profile = await prisma.carrierProfile.findUnique({
        where: { id: entityId },
        select: { id: true, userId: true, whatsappEnabled: true, hiddenByOwnerStatus: true },
      });
      if (!profile || !isEntityPubliclyVisible('carrierProfile', profile)) {
        throw new NotFoundException('الناقل غير موجود');
      }
      return { ownerId: profile.userId, whatsappEnabled: profile.whatsappEnabled };
    },
  },

  [ENTITY_TYPES.TRANSPORT_REQUEST]: {
    entityType: ENTITY_TYPES.TRANSPORT_REQUEST,
    loadTarget: async (prisma, entityId) => {
      const req = await prisma.transportRequest.findUnique({
        where: { id: entityId },
        select: { id: true, userId: true, status: true, hiddenByOwnerStatus: true },
      });
      if (!req) throw new NotFoundException('طلب النقل غير موجود');
      const isPublic = ['OPEN', 'QUOTED'].includes(req.status);
      if (!isPublic || !isEntityPubliclyVisible('transportRequest', req)) {
        throw new NotFoundException('طلب النقل غير موجود');
      }
      return { ownerId: req.userId, whatsappEnabled: false };
    },
  },
};

export const CONTACT_ENTITY_TYPES: string[] = Object.keys(CONTACT_REGISTRY);
