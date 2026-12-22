import { ConflictException } from '@nestjs/common';
import { ListingStatus, ListingType, Prisma } from '@prisma/client';
import { assertListingHasImagesForActive, lockListingRow } from '../validation/listing-images.guard';
import type { ActiveListingsLimitService } from '../services/active-listings-limit.service';
import type { EntityType } from '../constants/entity-types.constants';
import type { OwnerStatusSection } from './owner-status-policy';

const STALE_VERSION_MESSAGE = 'تم تعديل الإعلان من قبل مستخدم آخر أو أن النسخة غير متطابقة.';

/** Publishing waits on the per-user limit lock, so it needs more than the default timeout. */
export const OWNER_STATUS_TRANSACTION = { maxWait: 15000, timeout: 20000 };

interface OwnerStatusWrite<Row extends { id: string }> {
  section: OwnerStatusSection;
  entityType: EntityType;
  id: string;
  userId: string;
  to: ListingStatus;
  dealType: ListingType | null;
  activeListingsLimit: ActiveListingsLimitService;
  countImages: (tx: Prisma.TransactionClient) => Promise<number>;
  /** Must filter on the version and status that were checked, so a stale write matches no row. */
  write: (tx: Prisma.TransactionClient) => Promise<Row>;
}

/** Lock, publish checks, versioned write and search outbox. Call it inside one transaction. */
export async function writeOwnerStatusInTx<Row extends { id: string }>(
  tx: Prisma.TransactionClient,
  change: OwnerStatusWrite<Row>,
): Promise<Row> {
  await lockListingRow(tx, change.section, change.id);
  if (change.to === 'ACTIVE') {
    const imageCount = await change.countImages(tx);
    assertListingHasImagesForActive(change.section, imageCount, change.dealType);
    await change.activeListingsLimit.assertWithinLimit(change.userId, tx, change.section);
  }
  const row = await change.write(tx);
  await tx.outboxEvent.create({
    data: { entityType: change.entityType, entityId: row.id, action: 'UPSERT' },
  });
  return row;
}

/** A versioned write that matched no row (P2025) is a stale client: 409. */
export function rethrowStaleVersion(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
    throw new ConflictException(STALE_VERSION_MESSAGE);
  }
  throw error;
}
