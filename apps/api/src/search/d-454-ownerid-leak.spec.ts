import { SearchService } from './search.service';
import { SearchDocument, stripServerOnlyFields } from './search-documents';
import { noKnownMake, prismaWhereVisible, sectionsPrisma } from '../../test/helpers/search-mocks';
import { nobodyLive } from '../../test/helpers/operator-live';

/** Nobody is connected. */

describe('D-454: ownerId leak & isOwn boolean guarantee', () => {
  const rawMeiliHit: SearchDocument & {
    _formatted: Record<string, unknown>;
    _matchesPosition: Record<string, unknown>;
  } = {
    id: 'car-1',
    title: 'Skoda Octavia RS',
    description: 'Clean car in Muscat',
    price: 18000,
    ownerId: 'owner-secret-1',
    _formatted: {
      id: 'car-1',
      title: '<mark>Skoda</mark> Octavia RS',
      description: 'Clean car in Muscat',
      price: 18000,
      ownerId: 'owner-secret-1',
    },
    _matchesPosition: {
      title: [{ start: 0, length: 5 }],
      ownerId: [{ start: 0, length: 14 }],
    },
  };

  describe('stripServerOnlyFields unit', () => {
    it('removes ownerId at any depth, strips _matchesPosition, keeps only title/description in _formatted, and emits boolean isOwn', () => {
      const anon = stripServerOnlyFields(rawMeiliHit);
      expect(JSON.stringify(anon)).not.toContain('"ownerId"');
      expect(anon).not.toHaveProperty('_matchesPosition');
      expect(anon._formatted).toEqual({
        title: '<mark>Skoda</mark> Octavia RS',
        description: 'Clean car in Muscat',
      });
      expect(anon.isOwn).toBe(false);

      const ownerView = stripServerOnlyFields(rawMeiliHit, 'owner-secret-1');
      expect(JSON.stringify(ownerView)).not.toContain('"ownerId"');
      expect(ownerView.isOwn).toBe(true);

      const otherView = stripServerOnlyFields(rawMeiliHit, 'other-user-2');
      expect(JSON.stringify(otherView)).not.toContain('"ownerId"');
      expect(otherView.isOwn).toBe(false);
    });
  });

  describe('SearchService all response paths', () => {
    const makeMeiliMock = () => ({
      index: jest.fn(() => ({
        search: jest.fn(async () => ({
          hits: [{ ...rawMeiliHit }],
          estimatedTotalHits: 1,
          processingTimeMs: 2,
          query: 'Skoda',
          limit: 20,
          offset: 0,
        })),
      })),
      multiSearch: jest.fn(async ({ queries }: { queries: { indexUid: string }[] }) => ({
        results: queries.map((q) => ({
          indexUid: q.indexUid,
          hits: [{ ...rawMeiliHit }],
          estimatedTotalHits: 1,
          processingTimeMs: 2,
          query: 'Skoda',
          limit: 6,
          offset: 0,
        })),
      })),
    });

    it('single index search (entityType set) has no ownerId anywhere and emits boolean isOwn', async () => {
      const service = new SearchService(makeMeiliMock(), prismaWhereVisible(), noKnownMake, nobodyLive);
      const res = (await service.search({ q: 'Skoda', entityType: 'listings' })) as {
        items: Record<string, unknown>[];
      };
      expect(res.items).toHaveLength(1);
      expect(JSON.stringify(res)).not.toContain('"ownerId"');
      expect(res.items[0].isOwn).toBe(false);
    });

    it('entityType paging (page 2) has no ownerId anywhere and emits boolean isOwn for viewer', async () => {
      const service = new SearchService(makeMeiliMock(), prismaWhereVisible(), noKnownMake, nobodyLive);
      const res = (await service.search({ q: 'Skoda', entityType: 'listings', page: 2, limit: 10 }, 'owner-secret-1')) as {
        items: Record<string, unknown>[];
      };
      expect(res.items).toHaveLength(1);
      expect(JSON.stringify(res)).not.toContain('"ownerId"');
      expect(res.items[0].isOwn).toBe(true);
    });

    it('legacy multi-index search has no ownerId anywhere and emits boolean isOwn', async () => {
      const service = new SearchService(makeMeiliMock(), prismaWhereVisible(), noKnownMake, nobodyLive);
      const res = (await service.search({ q: 'Skoda' })) as {
        items: Record<string, unknown>[];
      };
      expect(res.items.length).toBeGreaterThan(0);
      expect(JSON.stringify(res)).not.toContain('"ownerId"');
      for (const item of res.items) {
        expect(typeof item.isOwn).toBe('boolean');
        expect(item.isOwn).toBe(false);
      }
    });

    it('view=sections has no ownerId anywhere and emits boolean isOwn', async () => {
      const row = {
        id: 'r1', title: 'Skoda', description: 'D', status: 'ACTIVE', createdAt: new Date(1000), sellerId: 'owner-secret-1',
        userId: 'owner-secret-1', images: [], specializations: [], equipmentTypes: [], operatorType: 'DRIVER', user: {},
      };
      const service = new SearchService(makeMeiliMock(), sectionsPrisma([row]).prisma, noKnownMake, nobodyLive);
      const res = (await service.search({ view: 'sections' })) as {
        sections: { items: Record<string, unknown>[] }[];
      };
      const items = res.sections.flatMap((section) => section.items);
      expect(items).toHaveLength(6);
      expect(JSON.stringify(res)).not.toContain('owner-secret-1');
      for (const item of items) expect(item.isOwn).toBe(false);
    });

    it('autocomplete has no ownerId anywhere', async () => {
      const service = new SearchService(makeMeiliMock(), prismaWhereVisible(), noKnownMake, nobodyLive);
      const res = await service.autocomplete('Sk');
      expect(res.length).toBeGreaterThan(0);
      expect(JSON.stringify(res)).not.toContain('"ownerId"');
    });
  });
});
