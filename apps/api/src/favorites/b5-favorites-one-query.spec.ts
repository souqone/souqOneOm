/**
 * B5: favorites fetch each non-car entity once.
 *
 * getUserFavorites loaded every bus, equipment, operator, spare part, service,
 * job and transport request favorite twice: once in full for the card, then a
 * second time for the small `entity` summary ({ id, title, image }). The summary
 * is the same data as the full record (same row, first image by `order`), so it
 * is built from the full record. The response must stay byte-identical.
 *
 * Hidden entries are left out before paging, so each type is also read once for
 * its visibility columns only.
 */
import { FavoritesService } from './favorites.service';
import { OPERATOR_NOT_LIVE } from '../operators/operator-live.service';
import { nobodyLive } from '../../test/helpers/operator-live';
import { favoriteRows } from '../../test/helpers/favorite-rows';

type Row = Record<string, unknown> & { id: string; images?: Array<{ url: string; order: number }> };
type Args = { where: { id: string }; select?: Record<string, unknown>; include?: Record<string, unknown> };

const IMAGES = [
  { url: 'https://img.example/1.jpg', order: 0 },
  { url: 'https://img.example/2.jpg', order: 1 },
];

function row(id: string, extra: Record<string, unknown> = {}): Row {
  return {
    id, title: `عنوان ${id}`, status: 'ACTIVE', hiddenByOwnerStatus: false, hiddenByModeration: false,
    deletedAt: null, images: IMAGES, user: { id: 'owner-1' }, ...extra,
  };
}

/** Answers like Prisma: `select` projects the fields (images honour `take`), `include` returns the row. */
function delegate(rows: Record<string, Row>) {
  const answer = jest.fn(async (args: Args) => {
    const r = rows[args.where.id];
    if (!r) return null;
    if (!args.select) return r;
    const out: Record<string, unknown> = {};
    for (const [key, spec] of Object.entries(args.select)) {
      if (key === 'images') {
        const take = (spec as { take?: number }).take ?? r.images?.length;
        out.images = (r.images ?? []).slice(0, take);
      } else {
        out[key] = r[key];
      }
    }
    return out;
  });
  const findMany = jest.fn(async (args: { where: { id: { in: string[] } }; include?: Record<string, unknown> }) =>
    args.where.id.in.map((id) => rows[id]).filter(Boolean),
  );
  return { findFirst: answer, findUnique: answer, findMany };
}

const CASES = [
  { entityType: 'BUS_LISTING', delegateName: 'busListing', key: 'busListing', summary: { title: 'title', image: true } },
  { entityType: 'EQUIPMENT_LISTING', delegateName: 'equipmentListing', key: 'equipmentListing', summary: { title: 'title', image: true } },
  { entityType: 'OPERATOR_LISTING', delegateName: 'operatorListing', key: 'operatorListing', summary: { title: 'title', image: false } },
  { entityType: 'SPARE_PART', delegateName: 'sparePart', key: 'sparePart', summary: { title: 'title', image: true } },
  { entityType: 'CAR_SERVICE', delegateName: 'carService', key: 'carService', summary: { title: 'title', image: true } },
  { entityType: 'JOB', delegateName: 'driverJob', key: 'job', summary: { title: 'title', image: false } },
  { entityType: 'TRANSPORT_REQUEST', delegateName: 'transportRequest', key: null, summary: { title: 'cargoDescription', image: false } },
] as const;

function setup(entityType: string, delegateName: string, entity: Row | null) {
  const rows: Record<string, Row> = entity ? { [entity.id]: entity } : {};
  const delegates: Record<string, ReturnType<typeof delegate>> = {};
  for (const c of CASES) delegates[c.delegateName] = delegate(c.delegateName === delegateName ? rows : {});
  const fav = { id: 'fav-1', entityType, entityId: 'e-1', createdAt: new Date('2026-12-01T10:00:00Z'), listing: null };
  const prisma = { ...delegates, favorite: { findMany: favoriteRows([fav]) } };
  return { delegates, service: new FavoritesService(prisma as never, {} as never, nobodyLive), fav };
}

describe('B5: favorites fetch each entity once and keep the response identical', () => {
  it.each(CASES)('$entityType: one full lookup, same response', async ({ entityType, delegateName, key, summary }) => {
    const entity = row('e-1', { cargoDescription: 'نقل أثاث' });
    const { delegates, service, fav } = setup(entityType, delegateName, entity);

    const result = await service.getUserFavorites('user-1');

    const lookups = delegates[delegateName].findMany.mock.calls.map(([args]) => Object.keys(args));
    expect(lookups).toEqual([expect.arrayContaining(['select']), expect.arrayContaining(['include'])]);

    expect(result).toEqual({
      items: [
        {
          id: fav.id,
          entityType,
          entityId: fav.entityId,
          createdAt: fav.createdAt,
          listing: null,
          entity: {
            id: 'e-1',
            title: entity[summary.title],
            image: summary.image ? IMAGES[0].url : null,
          },
          ...(key ? { [key]: key === 'operatorListing' ? { ...entity, ...OPERATOR_NOT_LIVE } : entity } : {}),
        },
      ],
      meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
    });
  });

  it('an entity with no images keeps image null in the summary', async () => {
    const entity = row('e-1', { images: [] });
    const { service } = setup('BUS_LISTING', 'busListing', entity);

    const result = await service.getUserFavorites('user-1');

    expect((result.items[0] as { entity: unknown }).entity).toEqual({ id: 'e-1', title: 'عنوان e-1', image: null });
  });

  it('a hidden or missing entity is still dropped without a second lookup', async () => {
    const hidden = setup('CAR_SERVICE', 'carService', row('e-1', { hiddenByOwnerStatus: true }));
    const missing = setup('CAR_SERVICE', 'carService', null);

    expect((await hidden.service.getUserFavorites('user-1')).items).toEqual([]);
    expect((await missing.service.getUserFavorites('user-1')).items).toEqual([]);
    expect(hidden.delegates.carService.findMany).toHaveBeenCalledTimes(1);
    expect(missing.delegates.carService.findMany).toHaveBeenCalledTimes(1);
  });

  it('batches 20 mixed favorites into at most 1 query per entity type, preserves order, and strips moderation/contact fields', async () => {
    const types = [
      'BUS_LISTING',
      'EQUIPMENT_LISTING',
      'SPARE_PART',
      'CAR_SERVICE',
      'OPERATOR_LISTING',
    ] as const;
    const favs = Array.from({ length: 20 }, (_, i) => ({
      id: `fav-${i}`,
      entityType: types[i % types.length],
      entityId: `e-${i}`,
      createdAt: new Date(`2026-12-01T10:${String(i).padStart(2, '0')}:00Z`),
      listing: null,
    }));

    const rowsByDelegate: Record<string, Record<string, Row>> = {
      busListing: {},
      equipmentListing: {},
      sparePart: {},
      carService: {},
      operatorListing: {},
      driverJob: {},
      transportRequest: {},
    };
    const keyMap: Record<(typeof types)[number], string> = {
      BUS_LISTING: 'busListing',
      EQUIPMENT_LISTING: 'equipmentListing',
      SPARE_PART: 'sparePart',
      CAR_SERVICE: 'carService',
      OPERATOR_LISTING: 'operatorListing',
    };
    for (const fav of favs) {
      const delName = keyMap[fav.entityType];
      rowsByDelegate[delName][fav.entityId] = row(fav.entityId, {
        moderationReason: 'secret reason',
        moderatedAt: new Date('2026-12-01T00:00:00Z'),
        moderatedById: 'mod-1',
        contactPhone: '90000000',
        whatsapp: '90000000',
      });
    }

    const delegates: Record<string, ReturnType<typeof delegate>> = {};
    for (const c of CASES) delegates[c.delegateName] = delegate(rowsByDelegate[c.delegateName] ?? {});

    const prisma = { ...delegates, favorite: { findMany: favoriteRows(favs) } };
    const service = new FavoritesService(prisma as never, {} as never, nobodyLive);

    const result = await service.getUserFavorites('user-1', undefined, 1, 20);

    expect(result.items).toHaveLength(20);
    expect(result.items.map((it) => it.id)).toEqual(favs.map((f) => f.id));

    for (const delName of ['busListing', 'equipmentListing', 'sparePart', 'carService', 'operatorListing']) {
      // One for visibility, one for the page.
      expect(delegates[delName].findMany).toHaveBeenCalledTimes(2);
      expect(delegates[delName].findFirst).not.toHaveBeenCalled();
      expect(delegates[delName].findUnique).not.toHaveBeenCalled();
    }

    const firstBus = (result.items[0] as Record<string, any>).busListing;
    expect(firstBus).toBeDefined();
    expect(firstBus.moderationReason).toBeUndefined();
    expect(firstBus.moderatedAt).toBeUndefined();
    expect(firstBus.moderatedById).toBeUndefined();
    expect(firstBus.contactPhone).toBeUndefined();
    expect(firstBus.whatsapp).toBeUndefined();
  });
});
