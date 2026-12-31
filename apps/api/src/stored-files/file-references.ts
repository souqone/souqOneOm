import type { Prisma } from '@prisma/client';

interface FileReferenceSource {
  /** `Model.field` of the Prisma column; a test holds this list to the schema. */
  field: string;
  /**
   * The URLs of one account that hold `text`. The search goes through that account's own rows, by
   * an indexed owner column, so it does not grow with everyone else's data.
   */
  findUrls: (db: Prisma.TransactionClient, ownerId: string, text: string) => Promise<(string | null)[]>;
}

/**
 * Every column that can hold the URL of an uploaded file. A file is deleted only when none of its
 * owner's rows in them still points at it, so a new column that stores an upload belongs here.
 */
export const FILE_REFERENCE_SOURCES: readonly FileReferenceSource[] = [
  {
    field: 'ListingImage.url',
    findUrls: async (db, ownerId, text) =>
      (
        await db.listingImage.findMany({
          where: { url: { contains: text }, listing: { sellerId: ownerId } },
          select: { url: true },
        })
      ).map((row) => row.url),
  },
  {
    field: 'BusListingImage.url',
    findUrls: async (db, ownerId, text) =>
      (
        await db.busListingImage.findMany({
          where: { url: { contains: text }, busListing: { userId: ownerId } },
          select: { url: true },
        })
      ).map((row) => row.url),
  },
  {
    field: 'EquipmentListingImage.url',
    findUrls: async (db, ownerId, text) =>
      (
        await db.equipmentListingImage.findMany({
          where: { url: { contains: text }, equipmentListing: { userId: ownerId } },
          select: { url: true },
        })
      ).map((row) => row.url),
  },
  {
    field: 'SparePartImage.url',
    findUrls: async (db, ownerId, text) =>
      (
        await db.sparePartImage.findMany({
          where: { url: { contains: text }, sparePart: { sellerId: ownerId } },
          select: { url: true },
        })
      ).map((row) => row.url),
  },
  {
    field: 'CarServiceImage.url',
    findUrls: async (db, ownerId, text) =>
      (
        await db.carServiceImage.findMany({
          where: { url: { contains: text }, carService: { userId: ownerId } },
          select: { url: true },
        })
      ).map((row) => row.url),
  },
  {
    field: 'OperatorListing.profileImageUrl',
    findUrls: async (db, ownerId, text) =>
      (
        await db.operatorListing.findMany({
          where: { profileImageUrl: { contains: text }, userId: ownerId },
          select: { profileImageUrl: true },
        })
      ).map((row) => row.profileImageUrl),
  },
  {
    field: 'OperatorListing.certifications',
    // A list column has no partial match, and an account has one card: its entries are filtered here.
    findUrls: async (db, ownerId, text) =>
      (await db.operatorListing.findMany({ where: { userId: ownerId }, select: { certifications: true } }))
        .flatMap((row) => row.certifications)
        .filter((entry) => entry.includes(text)),
  },
  {
    field: 'User.avatarUrl',
    findUrls: async (db, ownerId, text) =>
      (
        await db.user.findMany({
          where: { avatarUrl: { contains: text }, id: ownerId },
          select: { avatarUrl: true },
        })
      ).map((row) => row.avatarUrl),
  },
  {
    field: 'Message.mediaUrl',
    findUrls: async (db, ownerId, text) =>
      (
        await db.message.findMany({
          where: { mediaUrl: { contains: text }, senderId: ownerId },
          select: { mediaUrl: true },
        })
      ).map((row) => row.mediaUrl),
  },
  ...(['licenseImageUrl', 'licenseBackImageUrl', 'idImageUrl', 'idBackImageUrl'] as const).map(
    (column): FileReferenceSource => ({
      field: `DriverVerification.${column}`,
      findUrls: async (db, ownerId, text) =>
        (
          await db.driverVerification.findMany({
            where: { [column]: { contains: text }, driverProfile: { userId: ownerId } },
            select: { licenseImageUrl: true, licenseBackImageUrl: true, idImageUrl: true, idBackImageUrl: true },
          })
        ).map((row) => row[column]),
    }),
  ),
  {
    field: 'JobApplication.resumeUrl',
    findUrls: async (db, ownerId, text) =>
      (
        await db.jobApplication.findMany({
          where: { resumeUrl: { contains: text }, applicantId: ownerId },
          select: { resumeUrl: true },
        })
      ).map((row) => row.resumeUrl),
  },
];
