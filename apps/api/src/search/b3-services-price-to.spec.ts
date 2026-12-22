import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SearchService } from './search.service';
import { SearchSyncWorker } from './search-sync.worker';
import { buildSearchDocument } from './search-documents';
import { INDEX_TO_DELEGATE, INDEX_TO_ENTITY_TYPE, SEARCHABLE_INDEXES } from './search-visibility';
import { createTypedMock } from '../../test/helpers/mock-factory';
import { RedisService } from '../redis/redis.service';

/**
 * B3: services search documents must carry `priceTo`.
 *
 * Browse sends `priceFrom` and `priceTo`, and the mobile service card shows a
 * price range when `priceTo` is set. Without it in the search document, search
 * results show only the starting price for the same service.
 */

const dec = (v: string) => new Prisma.Decimal(v);

function serviceRow(priceTo: Prisma.Decimal | null) {
  return {
    id: 'service-1', title: 'غسيل سيارات متنقل', slug: 'slug', description: 'وصف',
    serviceType: 'WASH', providerName: 'مغسلة النور', providerType: 'COMPANY',
    priceFrom: dec('5'), priceTo, currency: 'OMR', isHomeService: true,
    status: 'ACTIVE', createdAt: new Date('2026-12-01T10:00:00Z'),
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
  mock[INDEX_TO_DELEGATE.services] = {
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

describe('B3 services search documents carry priceTo', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('the builder copies priceTo as a number', () => {
    const doc = buildSearchDocument('services', serviceRow(dec('15')));
    expect(doc.priceTo).toBe(15);
    expect(doc.priceFrom).toBe(5);
  });

  it('the builder keeps priceTo as null when the service has no upper price', () => {
    const doc = buildSearchDocument('services', serviceRow(null));
    expect(doc).toHaveProperty('priceTo', null);
  });

  it('the sync worker and reindex both index priceTo', async () => {
    const row = serviceRow(dec('15'));

    const workerMeili = capturingMeili();
    const workerSearch = new SearchService(workerMeili, prismaWith(row) as never, {} as never, createTypedMock<RedisService>());
    await new SearchSyncWorker(prismaWith(row) as never, workerSearch).handleSync({
      data: { entityType: INDEX_TO_ENTITY_TYPE.services, entityId: row.id, action: 'UPSERT' },
    } as never);

    const reindexMeili = capturingMeili();
    await new SearchService(reindexMeili, prismaWith(row) as never, {} as never, createTypedMock<RedisService>()).reindexAll();

    expect((workerMeili.added.services[0] as Record<string, unknown>).priceTo).toBe(15);
    expect((reindexMeili.added.services[0] as Record<string, unknown>).priceTo).toBe(15);
  });

  it('search returns priceTo from Meilisearch and from the PostgreSQL fallback', async () => {
    const row = serviceRow(dec('15'));
    const doc = buildSearchDocument('services', row);

    const meili = {
      index: () => ({
        search: jest.fn().mockResolvedValue({ hits: [doc], estimatedTotalHits: 1, processingTimeMs: 1 }),
      }),
    };
    const viaMeili = (await new SearchService(meili, prismaWith(row) as never, {} as never, createTypedMock<RedisService>()).search(
      { q: 'x', entityType: 'services' } as never,
    )) as SearchItems;

    const down = { index: () => ({ search: jest.fn().mockRejectedValue(new Error('down')) }) };
    const viaFallback = (await new SearchService(down, prismaWith(row) as never, {} as never, createTypedMock<RedisService>()).search(
      { q: 'x', entityType: 'services' } as never,
    )) as SearchItems;

    expect(viaMeili.items[0].priceTo).toBe(15);
    expect(viaFallback.items[0].priceTo).toBe(15);
  });
});
