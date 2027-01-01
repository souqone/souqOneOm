/**
 * B4: list and favorites responses carry `_count.images`.
 *
 * Cards show the photo count. Parts, services, equipment and operators lists
 * already send `_count.images` (LIST_FIRST_IMAGE_AND_COUNT_INCLUDE). These did not:
 * - my bus listings loads one image only, so the card counted 1 photo;
 * - favorites load five images only, so a card counted at most 5 photos.
 * The cars and buses browse lists load every image, so their count is already right;
 * D-B17 (b17-list-image-counts.spec.ts) keeps them without `_count`, and B4 leaves them.
 * Additive only: the images arrays stay exactly as they were.
 */
import { BusesService } from '../buses/buses.service';
import { FavoritesService } from '../favorites/favorites.service';
import { nobodyLive } from '../../test/helpers/operator-live';
import { favoriteRows } from '../../test/helpers/favorite-rows';
import { mockStoredFiles } from '../../test/helpers/stored-files';

const IMAGE_COUNT = { _count: { select: { images: true } } };

function busesPrisma() {
  return {
    busListing: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
  };
}

function busesService(prisma: ReturnType<typeof busesPrisma>): BusesService {
  const redis = { get: jest.fn().mockResolvedValue(null), set: jest.fn().mockResolvedValue(undefined) };
  return new BusesService({} as never, prisma as never, redis as never, {} as never, {} as never, {} as never, mockStoredFiles());
}

describe('B4: my bus listings and favorites carry the total image count', () => {
  it('my bus listings counts images and keeps the first image', async () => {
    const prisma = busesPrisma();
    await busesService(prisma).myListings('user-1');

    const include = prisma.busListing.findMany.mock.calls[0][0].include;
    expect(include).toEqual(expect.objectContaining(IMAGE_COUNT));
    expect(include.images).toEqual({ orderBy: { order: 'asc' }, take: 1 });
  });

  describe('favorites', () => {
    const visible = (id: string) => ({
      id, status: 'ACTIVE', hiddenByOwnerStatus: false, hiddenByModeration: false, deletedAt: null, images: [],
    });
    const lookup = () =>
      jest.fn(async (args: { where: { id: { in: string[] } } }) =>
        args.where.id.in.map((id) => visible(id)),
      );

    function favoritesPrisma() {
      return {
        busListing: { findMany: lookup() },
        equipmentListing: { findMany: lookup() },
        sparePart: { findMany: lookup() },
        carService: { findMany: lookup() },
        favorite: { findMany: favoriteRows<{ id: string; entityType?: string; entityId?: string }>([]) },
      };
    }

    it('the favorited car listing counts images and keeps five images', async () => {
      const prisma = favoritesPrisma();
      await new FavoritesService(prisma as never, {} as never, nobodyLive).getUserFavorites('user-1');

      const calls = prisma.favorite.findMany.mock.calls as unknown as Array<[{ include?: { listing: { include: Record<string, unknown> } } }]>;
      const include = calls.map(([args]) => args.include).find(Boolean)?.listing.include;
      expect(include).toEqual(expect.objectContaining(IMAGE_COUNT));
      expect(include?.images).toEqual({ orderBy: { order: 'asc' }, take: 5 });
    });

    it.each([
      ['BUS_LISTING', 'busListing'],
      ['EQUIPMENT_LISTING', 'equipmentListing'],
      ['SPARE_PART', 'sparePart'],
      ['CAR_SERVICE', 'carService'],
    ] as const)('a favorited %s counts images and keeps five images', async (entityType, delegate) => {
      const prisma = favoritesPrisma();
      prisma.favorite.findMany = favoriteRows([{ id: 'f-1', entityType, entityId: 'e-1' }]);
      await new FavoritesService(prisma as never, {} as never, nobodyLive).getUserFavorites('user-1');

      const calls = prisma[delegate].findMany.mock.calls as unknown as Array<[{ include?: Record<string, unknown> }]>;
      const include = calls.map(([args]) => args.include).find(Boolean);
      expect(include).toEqual(expect.objectContaining(IMAGE_COUNT));
      expect(include?.images).toEqual({ orderBy: { order: 'asc' }, take: 5 });
    });
  });
});
