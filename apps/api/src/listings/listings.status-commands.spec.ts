import { ListingStatus, Prisma } from '@prisma/client';
import { createMockPrisma, createTypedMock } from '../../test/helpers/mock-factory';
import { PrismaService } from '../prisma/prisma.service';
import { ListingsRepository } from './listings.repository';
import { ListingsService } from './listings.service';
import { mockStoredFiles } from '../../test/helpers/stored-files';

type Dependencies = ConstructorParameters<typeof ListingsService>;

describe('Car owner status commands', () => {
  it.each<[string, ListingStatus, ListingStatus, (service: ListingsService) => Promise<unknown>]>([
    ['archive', 'ACTIVE', 'ARCHIVED', (service) => service.archiveListing('car-1', 'u1', 4)],
    ['mark-sold', 'ACTIVE', 'SOLD', (service) => service.markListingSold('car-1', 'u1', 4)],
    ['restore', 'ARCHIVED', 'ACTIVE', (service) => service.restoreListing('car-1', 'u1', 4)],
    ['submit', 'DRAFT', 'ACTIVE', (service) => service.submitListing('car-1', 'u1', 4)],
  ])('%s writes the checked row once and adds exactly one outbox row', async (_command, from, to, send) => {
    const row = { id: 'car-1', sellerId: 'u1', status: from, dealType: 'SALE', version: 4 };
    const updateListing = jest.fn().mockResolvedValue({ ...row, status: to, version: 5 });
    const createOutboxRow = jest.fn();
    const tx = createTypedMock<Prisma.TransactionClient>({
      $executeRaw: jest.fn(),
      listing: { update: updateListing },
      listingImage: { count: jest.fn().mockResolvedValue(1) },
      outboxEvent: { create: createOutboxRow },
    });
    const prisma = createMockPrisma<PrismaService>({
      listing: { findUnique: jest.fn().mockResolvedValue(row) },
      $transaction: jest.fn(async (body: (client: Prisma.TransactionClient) => Promise<unknown>) => body(tx)),
    });
    const service = new ListingsService(
      prisma,
      createTypedMock<Dependencies[1]>({ del: jest.fn(), delPattern: jest.fn() }),
      createTypedMock<Dependencies[2]>(),
      new ListingsRepository(prisma),
      createTypedMock<Dependencies[4]>({ emit: jest.fn() }),
      createTypedMock<Dependencies[5]>({ assertCanPublish: jest.fn() }),
      createTypedMock<Dependencies[6]>({ assertWithinLimit: jest.fn() }),
      mockStoredFiles(),
    );

    await send(service);

    expect(updateListing.mock.calls.map(([args]) => [args.where, args.data])).toEqual([
      [{ id: 'car-1', version: 4, status: from }, { status: to, version: { increment: 1 } }],
    ]);
    expect(createOutboxRow.mock.calls).toEqual([
      [{ data: { entityType: 'LISTING', entityId: 'car-1', action: 'UPSERT' } }],
    ]);
  });
});
