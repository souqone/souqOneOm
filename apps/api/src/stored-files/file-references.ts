import type { Prisma } from '@prisma/client';

/** One stored URL and the account it belongs to. */
interface FileReference {
  url: string | null;
  ownerId: string;
}

interface FileReferenceSource {
  /** `Model.field` of the Prisma column; a test holds this list to the schema. */
  field: string;
  find: (db: Prisma.TransactionClient, searchTexts: string[]) => Promise<FileReference[]>;
}

const anyOf = <F extends string>(field: F, searchTexts: string[]) =>
  searchTexts.map((text) => ({ [field]: { contains: text } }) as Record<F, { contains: string }>);

/**
 * Every column that can hold the URL of an uploaded file. A file is deleted only when none of
 * them still points at it, so a new column that stores an upload belongs here.
 */
export const FILE_REFERENCE_SOURCES: readonly FileReferenceSource[] = [
  {
    field: 'ListingImage.url',
    find: async (db, texts) =>
      (
        await db.listingImage.findMany({
          where: { OR: anyOf('url', texts) },
          select: { url: true, listing: { select: { sellerId: true } } },
        })
      ).map((row) => ({ url: row.url, ownerId: row.listing.sellerId })),
  },
  {
    field: 'BusListingImage.url',
    find: async (db, texts) =>
      (
        await db.busListingImage.findMany({
          where: { OR: anyOf('url', texts) },
          select: { url: true, busListing: { select: { userId: true } } },
        })
      ).map((row) => ({ url: row.url, ownerId: row.busListing.userId })),
  },
  {
    field: 'EquipmentListingImage.url',
    find: async (db, texts) =>
      (
        await db.equipmentListingImage.findMany({
          where: { OR: anyOf('url', texts) },
          select: { url: true, equipmentListing: { select: { userId: true } } },
        })
      ).map((row) => ({ url: row.url, ownerId: row.equipmentListing.userId })),
  },
  {
    field: 'SparePartImage.url',
    find: async (db, texts) =>
      (
        await db.sparePartImage.findMany({
          where: { OR: anyOf('url', texts) },
          select: { url: true, sparePart: { select: { sellerId: true } } },
        })
      ).map((row) => ({ url: row.url, ownerId: row.sparePart.sellerId })),
  },
  {
    field: 'CarServiceImage.url',
    find: async (db, texts) =>
      (
        await db.carServiceImage.findMany({
          where: { OR: anyOf('url', texts) },
          select: { url: true, carService: { select: { userId: true } } },
        })
      ).map((row) => ({ url: row.url, ownerId: row.carService.userId })),
  },
  {
    field: 'OperatorListing.profileImageUrl',
    find: async (db, texts) =>
      (
        await db.operatorListing.findMany({
          where: { OR: anyOf('profileImageUrl', texts) },
          select: { profileImageUrl: true, userId: true },
        })
      ).map((row) => ({ url: row.profileImageUrl, ownerId: row.userId })),
  },
  {
    field: 'User.avatarUrl',
    find: async (db, texts) =>
      (
        await db.user.findMany({
          where: { OR: anyOf('avatarUrl', texts) },
          select: { avatarUrl: true, id: true },
        })
      ).map((row) => ({ url: row.avatarUrl, ownerId: row.id })),
  },
  {
    field: 'Message.mediaUrl',
    find: async (db, texts) =>
      (
        await db.message.findMany({
          where: { OR: anyOf('mediaUrl', texts) },
          select: { mediaUrl: true, senderId: true },
        })
      ).map((row) => ({ url: row.mediaUrl, ownerId: row.senderId })),
  },
  ...(['licenseImageUrl', 'licenseBackImageUrl', 'idImageUrl', 'idBackImageUrl'] as const).map(
    (column): FileReferenceSource => ({
      field: `DriverVerification.${column}`,
      find: async (db, texts) =>
        (
          await db.driverVerification.findMany({
            where: { OR: anyOf(column, texts) },
            select: {
              licenseImageUrl: true,
              licenseBackImageUrl: true,
              idImageUrl: true,
              idBackImageUrl: true,
              driverProfile: { select: { userId: true } },
            },
          })
        ).map((row) => ({ url: row[column], ownerId: row.driverProfile.userId })),
    }),
  ),
  {
    field: 'JobApplication.resumeUrl',
    find: async (db, texts) =>
      (
        await db.jobApplication.findMany({
          where: { OR: anyOf('resumeUrl', texts) },
          select: { resumeUrl: true, applicantId: true },
        })
      ).map((row) => ({ url: row.resumeUrl, ownerId: row.applicantId })),
  },
];
