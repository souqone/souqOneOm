import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ListingStatus, Prisma } from '@prisma/client';
import { createMockPrisma, createTypedMock } from '../../../test/helpers/mock-factory';
import { PrismaService } from '../../prisma/prisma.service';
import { ActiveListingsLimitService } from '../services/active-listings-limit.service';
import { SellerContactGate } from '../services/seller-contact-gate.service';
import { executeOwnerStatusCommand, OwnerStatusCommand, OwnerStatusSnapshot } from './owner-status-write';

type Row = { id: string; status: ListingStatus };

const stored: OwnerStatusSnapshot = { ownerId: 'owner', status: 'ACTIVE', dealType: 'SALE', isDeleted: false };

function setup(snapshot: OwnerStatusSnapshot | null, to: ListingStatus) {
  const committed: string[] = [];
  const createOutboxRow = jest.fn();
  const tx = createTypedMock<Prisma.TransactionClient>({
    $executeRaw: jest.fn(),
    outboxEvent: { create: createOutboxRow },
  });
  const prisma = createMockPrisma<PrismaService>({
    $transaction: jest.fn(async (body: (client: Prisma.TransactionClient) => Promise<Row>) => {
      const row = await body(tx);
      committed.push('commit');
      return row;
    }),
  });
  const assertCanPublish = jest.fn(async () => '+96800000000');
  const assertWithinLimit = jest.fn();
  const countImages = jest.fn(async () => 1);
  const write = jest.fn(async (): Promise<Row> => ({ id: 'item-1', status: to }));
  const afterCommit = jest.fn(async () => {
    committed.push('afterCommit');
  });
  const command: OwnerStatusCommand<Row> = {
    section: 'parts',
    entityType: 'SPARE_PART',
    id: 'item-1',
    userId: 'owner',
    to,
    version: 3,
    messages: { notFound: 'missing', notOwner: 'not yours' },
    load: async () => snapshot,
    countImages,
    write,
    afterCommit,
  };
  const run = () =>
    executeOwnerStatusCommand(
      {
        prisma,
        sellerContactGate: createTypedMock<SellerContactGate>({ assertCanPublish }),
        activeListingsLimit: createTypedMock<ActiveListingsLimitService>({ assertWithinLimit }),
      },
      command,
    );
  return { run, tx, committed, createOutboxRow, assertCanPublish, assertWithinLimit, countImages, write, afterCommit };
}

describe('executeOwnerStatusCommand', () => {
  it.each<[string, OwnerStatusSnapshot | null, new (message: string) => Error, string]>([
    ['the row does not exist', null, NotFoundException, 'missing'],
    ['the row is soft-deleted', { ...stored, isDeleted: true }, NotFoundException, 'missing'],
    ['the caller is not the owner', { ...stored, ownerId: 'someone-else' }, ForbiddenException, 'not yours'],
  ])('refuses before writing when %s', async (_case, snapshot, errorType, message) => {
    const { run, write, afterCommit } = setup(snapshot, 'ARCHIVED');

    const failure = run();

    await expect(failure).rejects.toThrow(errorType);
    await expect(failure).rejects.toThrow(message);
    expect(write).not.toHaveBeenCalled();
    expect(afterCommit).not.toHaveBeenCalled();
  });

  it('refuses a transition the policy does not list, before the contact gate', async () => {
    const { run, assertCanPublish, write } = setup({ ...stored, status: 'SOLD' }, 'ACTIVE');

    await expect(run()).rejects.toThrow(BadRequestException);

    expect(assertCanPublish).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it.each<[ListingStatus, ListingStatus, number]>([
    ['ACTIVE', 'ARCHIVED', 0],
    ['ACTIVE', 'SOLD', 0],
    ['ARCHIVED', 'ACTIVE', 1],
  ])('%s -> %s runs each publish check %i time(s)', async (from, to, times) => {
    const { run, assertCanPublish, countImages, assertWithinLimit } = setup({ ...stored, status: from }, to);

    await run();

    expect(assertCanPublish).toHaveBeenCalledTimes(times);
    expect(countImages).toHaveBeenCalledTimes(times);
    expect(assertWithinLimit).toHaveBeenCalledTimes(times);
  });

  it('writes against the checked status and version, then one outbox row, then the after-commit work', async () => {
    const { run, tx, committed, write, createOutboxRow, afterCommit } = setup(stored, 'ARCHIVED');

    await expect(run()).resolves.toEqual({ id: 'item-1', status: 'ARCHIVED' });

    expect(write).toHaveBeenCalledWith(tx, { id: 'item-1', from: 'ACTIVE', to: 'ARCHIVED', version: 3 });
    expect(createOutboxRow.mock.calls).toEqual([
      [{ data: { entityType: 'SPARE_PART', entityId: 'item-1', action: 'UPSERT' } }],
    ]);
    expect(committed).toEqual(['commit', 'afterCommit']);
    expect(afterCommit).toHaveBeenCalledWith({ id: 'item-1', status: 'ARCHIVED' });
  });

  it('answers 409 when the versioned write matches no row, without outbox or after-commit work', async () => {
    const { run, write, createOutboxRow, afterCommit } = setup(stored, 'ARCHIVED');
    write.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('no row', { code: 'P2025', clientVersion: 'test' }),
    );

    await expect(run()).rejects.toThrow(ConflictException);

    expect(createOutboxRow).not.toHaveBeenCalled();
    expect(afterCommit).not.toHaveBeenCalled();
  });

  it('passes other failures through and skips the after-commit work', async () => {
    const { run, createOutboxRow, afterCommit } = setup(stored, 'ARCHIVED');
    createOutboxRow.mockRejectedValue(new Error('outbox down'));

    await expect(run()).rejects.toThrow('outbox down');

    expect(afterCommit).not.toHaveBeenCalled();
  });
});
