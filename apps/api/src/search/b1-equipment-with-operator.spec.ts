import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SearchService } from './search.service';
import { SearchSyncWorker } from './search-sync.worker';
import { buildSearchDocument } from './search-documents';
import { INDEX_TO_DELEGATE, INDEX_TO_ENTITY_TYPE, SEARCHABLE_INDEXES } from './search-visibility';
import { createTypedMock } from '../../test/helpers/mock-factory';
import { RedisService } from '../redis/redis.service';

/**
 * B1: equipment search documents must carry `withOperator`.
 *
 * The mobile equipment card shows the "مع مشغل" badge on rentals from this flag
 * (souqoneapp src/utils/mappers.ts maps it to `withDriver`). Without it in the
 * search document, the badge never shows in search results.
 */

const dec = (v: string) => new Prisma.Decimal(v);

function rentalRow(withOperator: boolean) {
  return {
    id: 'equipment-rent-1', title: 'حفار للإيجار', slug: 'slug', description: 'وصف',
    equipmentType: 'EXCAVATOR', dealType: 'RENTAL', make: 'CAT', model: '320', year: 2019,
    condition: 'USED', hoursUsed: 3000, price: null, dailyPrice: dec('80'), monthlyPrice: dec('1800'),
    budgetMin: null, budgetMax: null, currency: 'OMR', isPriceNegotiable: false, withOperator,
    isPremium: false, status: 'ACTIVE', viewCount: 3, createdAt: new Date('2026-12-01T10:00:00Z'),
    governorateId: 3, wilayaId: 31,
    governorateRef: { id: 3, nameAr: 'مسقط' }, wilayaRef: { id: 31, nameAr: 'بوشر' },
    images: [{ url: 'https://img.example/first.jpg' }], _count: { images: 2 },
    userId: 'owner-1', user: { isVerified: true },
  };
}

function prismaWith(row: Record<string, unknown>) {
  const empty = () => ({ findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) });
  const mock: Record<string, unknown> = {};
  for (const i of SEARCHABLE_INDEXES) mock[INDEX_TO_DELEGATE[i]] = empty();
  mock.driverJob = empty();
  mock[INDEX_TO_DELEGATE.equipment] = {
    findUnique: jest.fn().mockResolvedValue(row),
    findMany: jest.fn().mockResolvedValue([row]),
    count: jest.fn().mockResolvedValue(1),
  };
  mock.user = { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) };
  return mock;
}

function capturingMeili() {
  const added: Record<string, unknown[]> = {};
  return {
    added,
    index: (name: string) => ({
      addDocuments: jest.fn(async (docs: unknown[]) => {
        added[name] = [...(added[name] ?? []), ...docs];
      }),
    }),
  };
}

type SearchItems = { items: Record<string, unknown>[] };

describe('B1 equipment search documents carry withOperator', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it.each([true, false])('the builder copies withOperator = %s', (withOperator) => {
    const doc = buildSearchDocument('equipment', rentalRow(withOperator));
    expect(doc.withOperator).toBe(withOperator);
  });

  it('the sync worker and reindex both index withOperator', async () => {
    const row = rentalRow(true);

    const workerMeili = capturingMeili();
    const workerSearch = new SearchService(workerMeili, prismaWith(row) as never, {} as never, createTypedMock<RedisService>());
    await new SearchSyncWorker(prismaWith(row) as never, workerSearch).handleSync({
      data: { entityType: INDEX_TO_ENTITY_TYPE.equipment, entityId: row.id, action: 'UPSERT' },
    } as never);

    const reindexMeili = capturingMeili();
    await new SearchService(reindexMeili, prismaWith(row) as never, {} as never, createTypedMock<RedisService>()).reindexAll();

    expect((workerMeili.added.equipment[0] as Record<string, unknown>).withOperator).toBe(true);
    expect((reindexMeili.added.equipment[0] as Record<string, unknown>).withOperator).toBe(true);
  });

  it('search returns withOperator from Meilisearch and from the PostgreSQL fallback', async () => {
    const row = rentalRow(true);
    const doc = buildSearchDocument('equipment', row);

    const meili = {
      index: () => ({
        search: jest.fn().mockResolvedValue({ hits: [doc], estimatedTotalHits: 1, processingTimeMs: 1 }),
      }),
    };
    const viaMeili = (await new SearchService(meili, prismaWith(row) as never, {} as never, createTypedMock<RedisService>()).search(
      { q: 'x', entityType: 'equipment' } as never,
    )) as SearchItems;

    const down = { index: () => ({ search: jest.fn().mockRejectedValue(new Error('down')) }) };
    const viaFallback = (await new SearchService(down, prismaWith(row) as never, {} as never, createTypedMock<RedisService>()).search(
      { q: 'x', entityType: 'equipment' } as never,
    )) as SearchItems;

    expect(viaMeili.items[0].withOperator).toBe(true);
    expect(viaFallback.items[0].withOperator).toBe(true);
  });
});
