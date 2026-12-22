import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ListingStatus, ListingType, Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { assertListingHasImagesForActive, lockListingRow } from '../validation/listing-images.guard';
import type { ActiveListingsLimitService } from '../services/active-listings-limit.service';
import type { SellerContactGate } from '../services/seller-contact-gate.service';
import type { EntityType } from '../constants/entity-types.constants';
import { assertOwnerTransition, OwnerStatusSection } from './owner-status-policy';

const STALE_VERSION_MESSAGE = 'تم تعديل الإعلان من قبل مستخدم آخر أو أن النسخة غير متطابقة.';

/** Publishing waits on the per-user limit lock, so it needs more than the default timeout. */
const OWNER_STATUS_TRANSACTION = { maxWait: 15000, timeout: 20000 };

/** What the command checks on a stored row, whatever the section names its columns. */
export interface OwnerStatusSnapshot {
  ownerId: string;
  status: ListingStatus;
  dealType: ListingType | null;
  isDeleted: boolean;
}

/** A write must match the row only while it still has the checked version and status. */
export interface OwnerStatusRowChange {
  id: string;
  from: ListingStatus;
  to: ListingStatus;
  version: number;
}

interface OwnerStatusDependencies {
  prisma: PrismaService;
  sellerContactGate: SellerContactGate;
  activeListingsLimit: ActiveListingsLimitService;
}

export interface OwnerStatusCommand<Row extends { id: string }> {
  section: OwnerStatusSection;
  entityType: EntityType;
  id: string;
  userId: string;
  to: ListingStatus;
  version: number;
  messages: { notFound: string; notOwner: string };
  load: () => Promise<OwnerStatusSnapshot | null>;
  countImages: (tx: Prisma.TransactionClient) => Promise<number>;
  write: (tx: Prisma.TransactionClient, change: OwnerStatusRowChange) => Promise<Row>;
  /** Cache invalidation and events. Runs only once the transaction has committed. */
  afterCommit: (row: Row) => Promise<void>;
}

/** One owner status change for any section: checks, one transaction, then the after-commit work. */
export async function executeOwnerStatusCommand<Row extends { id: string }>(
  dependencies: OwnerStatusDependencies,
  command: OwnerStatusCommand<Row>,
): Promise<Row> {
  const current = await command.load();
  if (!current || current.isDeleted) throw new NotFoundException(command.messages.notFound);
  if (current.ownerId !== command.userId) throw new ForbiddenException(command.messages.notOwner);
  assertOwnerTransition(command.section, current.status, command.to, current.dealType);
  if (command.to === 'ACTIVE') await dependencies.sellerContactGate.assertCanPublish(command.userId);

  const row = await dependencies.prisma
    .$transaction(
      (tx) => writeOwnerStatusInTx(tx, dependencies.activeListingsLimit, command, current),
      OWNER_STATUS_TRANSACTION,
    )
    .catch(rethrowStaleVersion);

  await command.afterCommit(row);
  return row;
}

/** Lock, publish checks, versioned write and search outbox, inside one transaction. */
async function writeOwnerStatusInTx<Row extends { id: string }>(
  tx: Prisma.TransactionClient,
  activeListingsLimit: ActiveListingsLimitService,
  command: OwnerStatusCommand<Row>,
  current: OwnerStatusSnapshot,
): Promise<Row> {
  const { section, id, userId, to, version } = command;
  await lockListingRow(tx, section, id);
  if (to === 'ACTIVE') {
    const imageCount = await command.countImages(tx);
    assertListingHasImagesForActive(section, imageCount, current.dealType);
    await activeListingsLimit.assertWithinLimit(userId, tx, section);
  }
  const row = await command.write(tx, { id, from: current.status, to, version });
  await tx.outboxEvent.create({
    data: { entityType: command.entityType, entityId: row.id, action: 'UPSERT' },
  });
  return row;
}

/** A versioned write that matched no row (P2025) is a stale client: 409. */
function rethrowStaleVersion(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
    throw new ConflictException(STALE_VERSION_MESSAGE);
  }
  throw error;
}
