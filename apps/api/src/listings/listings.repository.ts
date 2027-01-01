import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { USER_SELECT_LISTING_PUBLIC } from '../common/constants/user-select.constant';
import type { OwnerStatusRowChange } from '../common/listing-status/owner-status-write';

export const PUBLIC_LISTING_INCLUDE = {
  seller: { select: USER_SELECT_LISTING_PUBLIC },
  images: { orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] as Prisma.ListingImageOrderByWithRelationInput[] },
  governorateRef: true,
  wilayaRef: true,
} as const;

@Injectable()
export class ListingsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: Prisma.ListingCreateInput, tx?: Prisma.TransactionClient) {
    const execute = async (client: Prisma.TransactionClient) => {
      const listing = await client.listing.create({
        data,
        include: PUBLIC_LISTING_INCLUDE,
      });
      await client.outboxEvent.create({
        data: {
          entityType: ENTITY_TYPES.LISTING,
          entityId: listing.id,
          action: 'UPSERT',
        },
      });
      return listing;
    };

    if (tx) {
      return execute(tx);
    }

    return this.prisma.$transaction(execute, { maxWait: 15000, timeout: 20000 });
  }

  async findMany(
    where: Prisma.ListingWhereInput,
    orderBy: Prisma.ListingOrderByWithRelationInput,
    skip: number,
    take: number,
  ) {
    return this.prisma.$transaction([this.readSlice(where, [orderBy], { skip, take }), this.count(where)]);
  }

  /** Prisma sends the query when it is awaited, so the same one can be part of a transaction. */
  readSlice(
    where: Prisma.ListingWhereInput,
    orderBy: Prisma.ListingOrderByWithRelationInput[],
    slice: { skip: number; take: number },
  ) {
    return this.prisma.listing.findMany({
      where,
      ...slice,
      // The id keeps pages stable on ties.
      orderBy: [...orderBy, { id: 'desc' }],
      include: PUBLIC_LISTING_INCLUDE,
    });
  }

  count(where: Prisma.ListingWhereInput) {
    return this.prisma.listing.count({ where });
  }

  async countByMake(where: Prisma.ListingWhereInput) {
    const groups = await this.prisma.listing.groupBy({ by: ['make'], where, _count: { _all: true } });
    return groups.map(({ make, _count }) => ({ make, count: _count._all }));
  }

  async findById(id: string) {
    return this.prisma.listing.findUnique({
      where: { id },
      include: PUBLIC_LISTING_INCLUDE,
    });
  }

  async findBySlug(slug: string) {
    return this.prisma.listing.findUnique({
      where: { slug },
      include: PUBLIC_LISTING_INCLUDE,
    });
  }

  async update(
    id: string,
    data: Prisma.ListingUpdateInput,
    expectedVersion: number,
    tx?: Prisma.TransactionClient,
  ) {
    const execute = async (client: Prisma.TransactionClient) => {
      const listing = await client.listing.update({
        where: { id, version: expectedVersion },
        data: { ...data, version: { increment: 1 } },
        include: PUBLIC_LISTING_INCLUDE,
      });
      await client.outboxEvent.create({
        data: {
          entityType: ENTITY_TYPES.LISTING,
          entityId: listing.id,
          action: 'UPSERT',
        },
      });
      return listing;
    };

    if (tx) {
      return execute(tx);
    }

    return this.prisma.$transaction(execute, { maxWait: 15000, timeout: 20000 });
  }

  /** The owner status write. The caller owns the transaction and the outbox row. */
  async writeOwnerStatus(tx: Prisma.TransactionClient, change: OwnerStatusRowChange) {
    return tx.listing.update({
      where: { id: change.id, version: change.version, status: change.from },
      data: { status: change.to, version: { increment: 1 } },
      include: PUBLIC_LISTING_INCLUDE,
    });
  }

  async delete(id: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const listing = await tx.listing.delete({ where: { id } });
        await tx.outboxEvent.create({
          data: {
            entityType: ENTITY_TYPES.LISTING,
            entityId: id,
            action: 'DELETE',
          },
        });
        return listing;
      },
      { maxWait: 15000, timeout: 20000 },
    );
  }

  async incrementViewCount(id: string) {
    return this.prisma.listing.update({
      where: { id },
      data: { viewCount: { increment: 1 } },
    });
  }
}
