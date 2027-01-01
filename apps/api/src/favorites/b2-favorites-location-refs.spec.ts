/**
 * B2: favorites carry the location refs (governorateRef, wilayaRef), the same
 * shape the browse endpoints send. Buses and services have no legacy location
 * text, so without the refs their favorites cards show no location at all.
 * Additive only: no field removed or renamed.
 */
import { Test, TestingModule } from '@nestjs/testing';
import { FavoritesService } from './favorites.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OperatorLiveService } from '../operators/operator-live.service';
import { nobodyLive } from '../../test/helpers/operator-live';
import { favoriteRows } from '../../test/helpers/favorite-rows';

const GOVERNORATE = { id: 1, nameAr: 'مسقط', nameEn: 'Muscat', isActive: true };
const WILAYA = { id: 11, nameAr: 'السيب', nameEn: 'Seeb', isActive: true, governorateId: 1 };

function visibleEntity(id: string): Record<string, unknown> {
  return {
    id,
    title: `Item ${id}`,
    status: 'ACTIVE',
    hiddenByOwnerStatus: false,
    hiddenByModeration: false,
    deletedAt: null,
    images: [],
    governorateId: 1,
    wilayaId: 11,
    governorateRef: GOVERNORATE,
    wilayaRef: WILAYA,
  };
}

function buildPrisma() {
  const entityLookup = () => jest.fn(async (args: { where: { id: string } }) => visibleEntity(args.where.id));
  const batchLookup = () =>
    jest.fn(async (args: { where: { id: { in: string[] } } }) =>
      args.where.id.in.map((id) => visibleEntity(id)),
    );
  return {
    listing: { findUnique: jest.fn() },
    busListing: { findFirst: entityLookup(), findMany: batchLookup() },
    equipmentListing: { findFirst: entityLookup(), findMany: batchLookup() },
    operatorListing: { findUnique: entityLookup(), findMany: batchLookup() },
    sparePart: { findFirst: entityLookup(), findMany: batchLookup() },
    carService: { findFirst: entityLookup(), findMany: batchLookup() },
    driverJob: { findUnique: entityLookup(), findMany: batchLookup() },
    transportRequest: { findUnique: jest.fn(), findMany: jest.fn(async () => []) },
    favorite: {
      findMany: favoriteRows<ReturnType<typeof favorite>>([]),
    },
  };
}

type PrismaMock = ReturnType<typeof buildPrisma>;

async function buildService(prisma: PrismaMock): Promise<FavoritesService> {
  const module: TestingModule = await Test.createTestingModule({
    providers: [
      FavoritesService,
      { provide: PrismaService, useValue: prisma },
      { provide: NotificationsService, useValue: { create: jest.fn() } },
      { provide: OperatorLiveService, useValue: nobodyLive },
    ],
  }).compile();
  return module.get(FavoritesService);
}

function favorite(entityType: string, entityId: string, listing: unknown = null) {
  return { id: `fav-${entityId}`, entityType, entityId, createdAt: new Date(0), listing };
}

/** The lookup call that carries `include` is the full-entity fetch the cards are built from. */
function includeOf(mockFn: jest.Mock): Record<string, unknown> | undefined {
  const call = mockFn.mock.calls.find(([args]) => args && 'include' in args);
  return call?.[0].include;
}

const ENTITY_CASES: Array<{ entityType: string; delegate: keyof PrismaMock; method: string; responseKey: string }> = [
  { entityType: 'BUS_LISTING', delegate: 'busListing', method: 'findMany', responseKey: 'busListing' },
  { entityType: 'EQUIPMENT_LISTING', delegate: 'equipmentListing', method: 'findMany', responseKey: 'equipmentListing' },
  { entityType: 'OPERATOR_LISTING', delegate: 'operatorListing', method: 'findMany', responseKey: 'operatorListing' },
  { entityType: 'SPARE_PART', delegate: 'sparePart', method: 'findMany', responseKey: 'sparePart' },
  { entityType: 'CAR_SERVICE', delegate: 'carService', method: 'findMany', responseKey: 'carService' },
  { entityType: 'JOB', delegate: 'driverJob', method: 'findMany', responseKey: 'job' },
];

describe('B2: favorites carry governorateRef and wilayaRef', () => {
  it('loads the location refs with a favorited car listing', async () => {
    const prisma = buildPrisma();
    const service = await buildService(prisma);

    await service.getUserFavorites('user-1');

    const args = prisma.favorite.findMany.mock.calls.map(([call]) => call).find((call) => 'include' in call);
    expect((args as unknown as { include: { listing: { include: object } } }).include.listing.include).toEqual(
      expect.objectContaining({ governorateRef: true, wilayaRef: true }),
    );
  });

  it('returns the car listing location refs in the response', async () => {
    const prisma = buildPrisma();
    prisma.favorite.findMany = favoriteRows([favorite('LISTING', 'car-1', visibleEntity('car-1'))]);
    const service = await buildService(prisma);

    const result = await service.getUserFavorites('user-1');

    expect(result.items).toHaveLength(1);
    expect(result.items[0].listing).toEqual(
      expect.objectContaining({ governorateRef: GOVERNORATE, wilayaRef: WILAYA }),
    );
  });

  it.each(ENTITY_CASES)(
    'loads and returns the location refs for $entityType',
    async ({ entityType, delegate, method, responseKey }) => {
      const prisma = buildPrisma();
      prisma.favorite.findMany = favoriteRows([favorite(entityType, 'e-1')]);
      const service = await buildService(prisma);

      const result = await service.getUserFavorites('user-1');

      const lookup = (prisma[delegate] as Record<string, jest.Mock>)[method];
      expect(includeOf(lookup)).toEqual(expect.objectContaining({ governorateRef: true, wilayaRef: true }));
      expect(result.items).toHaveLength(1);
      expect((result.items[0] as Record<string, unknown>)[responseKey]).toEqual(
        expect.objectContaining({ governorateRef: GOVERNORATE, wilayaRef: WILAYA }),
      );
    },
  );
});
