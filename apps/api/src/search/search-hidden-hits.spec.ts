import { Logger } from '@nestjs/common';
import { createTypedMock } from '../../test/helpers/mock-factory';
import { noKnownMake, prismaWhereVisible } from '../../test/helpers/search-mocks';
import { RedisService } from '../redis/redis.service';
import { MATCHING_IDS_LIMIT, SearchService } from './search.service';

const HITS = [
  { id: 'shown', title: 'a' },
  { id: 'hidden', title: 'b' },
];

/** Meilisearch still holds both parts; the database has already hidden one of them. */
function searchWithLateIndex() {
  const partsResult = { indexUid: 'parts', hits: HITS, estimatedTotalHits: 21, processingTimeMs: 1 };
  const meili = {
    index: () => ({ search: async () => partsResult }),
    multiSearch: async () => ({ results: [partsResult] }),
  };
  return new SearchService(meili, prismaWhereVisible(['hidden']), noKnownMake, createTypedMock<RedisService>());
}

describe('a listing hidden before the index caught up', () => {
  it('is left out of a one-section search, its total and its pages', async () => {
    const result = await searchWithLateIndex().search({ q: 'x', entityType: 'parts', limit: 20 });

    expect(result).toMatchObject({ items: [{ id: 'shown' }], meta: { total: 20, totalPages: 1 } });
  });

  it('is left out of the section view', async () => {
    const result = await searchWithLateIndex().search({ q: 'x', view: 'sections' });

    expect(result).toMatchObject({ sections: [{ entityType: 'parts', items: [{ id: 'shown' }], total: 20 }] });
  });

  it('is left out of the mixed list', async () => {
    const result = await searchWithLateIndex().search({ q: 'x' });

    expect(result).toMatchObject({ items: [{ id: 'shown' }], meta: { total: 20 } });
  });
});

describe('matchingIds', () => {
  const searchOver = (meili: object | null) =>
    new SearchService(meili, prismaWhereVisible(), noKnownMake, createTypedMock<RedisService>());

  it('returns the ids of visible listings that match every word', async () => {
    const search = jest.fn().mockResolvedValue({ hits: HITS });

    await expect(searchOver({ index: () => ({ search }) }).matchingIds('parts', 'فلتر كامري')).resolves.toEqual([
      'shown',
      'hidden',
    ]);
    expect(search).toHaveBeenCalledWith(
      'فلتر كامري',
      expect.objectContaining({ filter: 'status = "ACTIVE"', matchingStrategy: 'all', limit: 1000 }),
    );
  });

  it('accepts a number close to the typed one only when no listing has it as written', async () => {
    const search = jest.fn().mockResolvedValueOnce({ hits: [] }).mockResolvedValueOnce({ hits: [{ id: 'close' }] });

    await expect(searchOver({ index: () => ({ search }) }).matchingIds('parts', '04465')).resolves.toEqual(['close']);
    expect(search.mock.calls.map(([text]) => text)).toEqual(['"04465"', '04465']);
  });

  it.each([
    ['as written, when an ad holds it', [0, 0, 1, 2], ['ad-0', 'ad-1']],
    ['with the fewest wrong letters, when no ad holds it as written', [1, 2], ['ad-0']],
  ])('keeps the ads that hold the text %s', async (_case, typoCounts, kept) => {
    const hits = typoCounts.map((typoCount, index) => ({ id: `ad-${index}`, _rankingScoreDetails: { typo: { typoCount } } }));
    const search = jest.fn().mockResolvedValue({ hits });

    await expect(searchOver({ index: () => ({ search }) }).matchingIds('parts', 'فيات')).resolves.toEqual(kept);
  });

  it('logs a line when a text matches more listings than one read returns', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const full = Array.from({ length: MATCHING_IDS_LIMIT }, (_, id) => ({ id }));
    const search = jest.fn().mockResolvedValueOnce({ hits: full }).mockResolvedValueOnce({ hits: full.slice(1) });

    await searchOver({ index: () => ({ search }) }).matchingIds('parts', 'فلتر');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('SEARCH_TEXT_CUT index=parts'));

    warn.mockClear();
    await searchOver({ index: () => ({ search }) }).matchingIds('parts', 'فلتر');
    expect(warn).not.toHaveBeenCalled();
  });

  it('returns null when Meilisearch is off, so the caller asks PostgreSQL', async () => {
    await expect(searchOver(null).matchingIds('parts', 'x')).resolves.toBeNull();
  });

  it('returns null when Meilisearch fails', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const down = { index: () => ({ search: jest.fn().mockRejectedValue(new Error('down')) }) };

    await expect(searchOver(down).matchingIds('parts', 'x')).resolves.toBeNull();
  });
});
