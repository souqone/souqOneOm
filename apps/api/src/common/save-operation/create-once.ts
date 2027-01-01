import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import type { EntityType } from '../constants/entity-types.constants';

/** Records, in the transaction that creates the listing, the save it came from. */
export type ClaimSave = (tx: Prisma.TransactionClient, entityId: string) => Promise<void>;

export interface Save {
  userId: string;
  entityType: EntityType;
  /** Missing from clients that do not send one yet: those create every time, as before. */
  operationId?: string;
}

interface SaveSteps<Listing> {
  create: (claim: ClaimSave) => Promise<Listing>;
  load: (entityId: string) => Promise<Listing>;
}

/**
 * Creates one listing for each operation id. A client that lost the answer sends the same id again
 * and gets the listing the first request made. That holds when both run at the same time too: the
 * primary key lets one transaction keep its claim and rolls the other back.
 */
export async function createOnce<Listing>(
  prisma: PrismaService,
  { userId, entityType, operationId }: Save,
  { create, load }: SaveSteps<Listing>,
): Promise<Listing> {
  if (!operationId) return create(async () => {});

  const key = { userId, entityType, operationId };
  const savedId = async () =>
    (await prisma.saveOperation.findUnique({ where: { userId_entityType_operationId: key } }))
      ?.entityId;

  const alreadySaved = await savedId();
  if (alreadySaved) return load(alreadySaved);

  try {
    return await create(async (tx, entityId) => {
      await tx.saveOperation.create({ data: { ...key, entityId } });
    });
  } catch (error) {
    // Whatever stopped this request (the claim, the duplicate check, the daily limit, a step after
    // the commit), if the listing of this draft is saved by now, that is the answer.
    const savedMeanwhile = await savedId();
    if (savedMeanwhile) return load(savedMeanwhile);
    throw error;
  }
}
