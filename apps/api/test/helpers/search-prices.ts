import request from 'supertest';
import { getApp } from '../setup';
import { CHEAPEST_RENTS, DEAREST_RENTS, RENTS_IN_RANGE } from './priced-ads';

interface Found {
  titles: string[];
  total: number;
}

const titlesOf = (items: { title: string }[]) => items.map(({ title }) => title);

async function search(query: object) {
  const { body } = await request(getApp().getHttpServer()).get('/api/search').query(query).expect(200);
  return body;
}

async function find(query: object): Promise<Found> {
  const { items, meta } = await search(query);
  return { titles: titlesOf(items), total: meta.total };
}

/** What the search must answer about the seeded ads (seedPricedAds), whichever engine answers it. */
export function itReadsPricesAsTheListsDo() {
  describe.each(['listings', 'buses', 'equipment'])('in %s', (entityType) => {
    it.each(RENTS_IN_RANGE)('keeps the rentals whose card is in the range: $range', async ({ from, to, titles }) => {
      const rents = { entityType, dealType: 'RENTAL', minPrice: from, maxPrice: to };

      const newest = await find(rents);
      expect({ ...newest, titles: newest.titles.sort() }).toEqual({ titles: [...titles].sort(), total: titles.length });
      expect(await find({ ...rents, sortBy: 'price:asc' })).toEqual({ titles, total: titles.length });
    });

    it('reads a price with no deal type as a sale price', async () => {
      expect((await find({ entityType, maxPrice: 300 })).titles).toEqual(['sale 300']);
    });

    it('sorts the days first and then the months', async () => {
      const rents = { entityType, dealType: 'RENTAL' };

      expect((await find({ ...rents, sortBy: 'price:asc' })).titles).toEqual(CHEAPEST_RENTS);
      expect((await find({ ...rents, sortBy: 'price:desc' })).titles).toEqual(DEAREST_RENTS);
    });

    it('sorts the ads a text matches, sales first, across the pages', async () => {
      const matching = { entityType, q: 'priced', sortBy: 'price:asc', limit: 2 };
      const titles: string[] = [];
      for (const page of [1, 2, 3]) titles.push(...(await find({ ...matching, page })).titles);

      expect(titles).toEqual(['sale 300', 'sale 9000', ...CHEAPEST_RENTS]);
    });
  });

  it.each([
    ['listings', { maxPrice: 5000 }, ['wanted 4000']],
    ['equipment', { maxPrice: 900 }, ['budget from 200', 'budget up to 900']],
    ['equipment', { maxPrice: 899 }, ['budget from 200']],
  ])('finds the wanted ads by what they offer: %s %j', async (entityType, range, titles) => {
    expect((await find({ entityType, dealType: 'WANTED', ...range })).titles.sort()).toEqual(titles);
  });

  it('shows each section of «all» in the same order', async () => {
    const { sections } = await search({ view: 'sections', q: 'priced', dealType: 'RENTAL', sortBy: 'price:desc' });
    const rents = sections.filter(({ total }: { total: number }) => total > 0);

    expect(rents.map(({ entityType }: { entityType: string }) => entityType)).toEqual(['listings', 'buses', 'equipment']);
    for (const { items } of rents) expect(titlesOf(items)).toEqual(DEAREST_RENTS);
  });
}
