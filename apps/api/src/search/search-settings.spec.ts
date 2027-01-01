import type { PrismaService } from '../prisma/prisma.service';
import type { OperatorLiveService } from '../operators/operator-live.service';
import { createMockPrisma, createTypedMock } from '../../test/helpers/mock-factory';
import { meiliTask, noKnownMake } from '../../test/helpers/search-mocks';
import { INDEX_CONFIGS, SearchService } from './search.service';
import { buildSynonymsMap, longNameRewriter } from './synonyms';

interface IndexSettings {
  searchableAttributes: string[];
  filterableAttributes: string[];
  synonyms: Record<string, string[]>;
  typoTolerance: { disableOnWords: string[] };
}

/** A Meilisearch that is down for its first requests, then keeps the settings each index gets. */
function meiliDownFor(failures: number) {
  const settings: Record<string, IndexSettings> = {};
  let left = failures;
  return {
    settings,
    createIndex: async () => {
      if (left > 0) {
        left -= 1;
        throw new Error('connect ECONNREFUSED');
      }
    },
    index: (name: string) => ({
      updateSettings: (sent: IndexSettings) => {
        settings[name] = sent;
        return meiliTask();
      },
    }),
  };
}

function searchServiceOn(meili: object) {
  const prisma = createMockPrisma<PrismaService>({
    brand: { findMany: async () => [{ name: 'Fiat', nameAr: 'فيات' }] },
    carModel: { findMany: async () => [{ name: 'Fiorino', nameAr: 'فيورينو' }] },
    busManufacturer: { findMany: async () => [{ name: 'Higer', nameAr: 'هايجر' }] },
  });
  return new SearchService(meili, prisma, noKnownMake, createTypedMock<OperatorLiveService>());
}

describe('search index settings', () => {
  it('reach every index at boot, with the Arabic names of the catalog as synonyms and as known words', async () => {
    const meili = meiliDownFor(0);

    await searchServiceOn(meili).onModuleInit();

    expect(Object.keys(meili.settings)).toEqual(Object.keys(INDEX_CONFIGS));
    const { filterableAttributes, synonyms, typoTolerance } = meili.settings.services;
    expect(filterableAttributes).toContain('priceFrom');
    expect(synonyms['فيات']).toEqual(['fiat']);
    expect(synonyms['فيورينو']).toEqual(['fiorino']);
    expect(synonyms['هايجر']).toEqual(['higer']);
    expect(typoTolerance.disableOnWords).toEqual(expect.arrayContaining(['فيات', 'fiat', 'فيورينو', 'روفر']));
  });

  describe('when Meilisearch is down at boot', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('are sent as soon as it is back', async () => {
      const meili = meiliDownFor(2);
      const service = searchServiceOn(meili);

      await service.onModuleInit();
      expect(meili.settings).toEqual({});

      await jest.advanceTimersByTimeAsync(60_000);
      expect(Object.keys(meili.settings)).toEqual(Object.keys(INDEX_CONFIGS));
    });

    it('are not tried again once the server is stopping', async () => {
      const service = searchServiceOn(meiliDownFor(1));

      await service.onModuleInit();
      service.onModuleDestroy();

      expect(jest.getTimerCount()).toBe(0);
    });
  });

  // Meilisearch 1.12 leaves a nested field of the documents it already has out of the search.
  it.each(Object.entries(INDEX_CONFIGS))('search only top-level fields in %s', (_index, { searchableAttributes }) => {
    expect(searchableAttributes.filter((attribute) => attribute.includes('.'))).toEqual([]);
  });
});

describe('a name too long to be a synonym', () => {
  const rewrite = longNameRewriter([
    { name: 'DFSK', nameAr: 'دي اف اس كي' },
    { name: 'JMC', nameAr: 'جاي ام سي' },
  ]);

  it.each([
    ['is searched by its English form', 'فلتر دي  اف اس كي 2022', 'فلتر DFSK 2022'],
    ['is left alone inside another word', 'عادي اف اس كي', 'عادي اف اس كي'],
    ['is not one of three words, which has a synonym', 'جاي ام سي', 'جاي ام سي'],
  ])('%s', (_rule, typed, asked) => {
    expect(rewrite(typed)).toBe(asked);
  });
});

describe('buildSynonymsMap', () => {
  it('joins a catalog name to the other spellings of the same make', () => {
    const synonyms = buildSynonymsMap([{ name: 'Mercedes Benz', nameAr: 'مرسيدس بنز' }]);

    expect(synonyms['مرسدس']).toEqual(expect.arrayContaining(['mercedes-benz', 'mercedes benz', 'مرسيدس بنز']));
  });

  it('leaves out a name with no Arabic form', () => {
    expect(buildSynonymsMap([{ name: 'Zzyzx', nameAr: ' ' }])).not.toHaveProperty('zzyzx');
  });
});
