import request from 'supertest';
import { closeTestApp, createTestApp, getApp, getPrisma, registerUser } from './setup';
import { CHEAPEST_RENTS, DEAREST_RENTS, RENTS, RENTS_IN_RANGE, SALES, seedPricedAds } from './helpers/priced-ads';

/** How each list names the same three things. */
const LISTS = {
  listings: { min: 'priceMin', max: 'priceMax', cheapest: 'sortBy=price&sortOrder=asc', dearest: 'sortBy=price&sortOrder=desc' },
  buses: { min: 'minPrice', max: 'maxPrice', cheapest: 'sort=price_asc', dearest: 'sort=price_desc' },
  equipment: { min: 'minPrice', max: 'maxPrice', cheapest: 'sortBy=price_asc', dearest: 'sortBy=price_desc' },
};
type ListName = keyof typeof LISTS;
const PRICED_LISTS: ListName[] = ['listings', 'buses', 'equipment'];

describe('prices in the lists (e2e)', () => {
  beforeAll(async () => {
    await createTestApp();
    const ownerId = (await registerUser()).user.id;
    await seedPricedAds(getPrisma(), ownerId);
  });

  afterAll(closeTestApp);

  const read = async (list: ListName, query: string): Promise<{ titles: string[]; total: number }> => {
    const { body } = await request(getApp().getHttpServer()).get(`/api/${list}?${query}`).expect(200);
    return { titles: body.items.map(({ title }: { title: string }) => title), total: body.meta.total };
  };

  describe.each(PRICED_LISTS)('/%s', (list) => {
    const { min, max, cheapest, dearest } = LISTS[list];

    it.each(RENTS_IN_RANGE)('keeps the rentals whose card is in the range: $range', async ({ from, to, titles }) => {
      const range = [from && `&${min}=${from}`, to && `&${max}=${to}`].filter(Boolean).join('');
      const shown = await read(list, `dealType=RENTAL&${cheapest}${range}`);

      expect(shown).toEqual({ titles, total: titles.length });
    });

    it('reads a price with no deal type as a sale price', async () => {
      expect((await read(list, `${max}=300`)).titles).toEqual(['sale 300']);
      expect((await read(list, `${min}=1&${dearest}`)).titles).toEqual(['sale 9000', 'sale 300']);
    });

    it('sorts the days first and then the months', async () => {
      expect((await read(list, `dealType=RENTAL&${cheapest}`)).titles).toEqual(CHEAPEST_RENTS);
      expect((await read(list, `dealType=RENTAL&${dearest}`)).titles).toEqual(DEAREST_RENTS);
    });

    it('sorts every deal type by its own price, sales first, across the pages', async () => {
      const titles: string[] = [];
      const { total } = await read(list, cheapest);
      for (let page = 1; page <= Math.ceil(total / 3); page++) {
        titles.push(...(await read(list, `${cheapest}&limit=3&page=${page}`)).titles);
      }

      expect(titles.slice(0, 6)).toEqual(['sale 300', 'sale 9000', ...CHEAPEST_RENTS]);
      expect(new Set(titles).size).toBe(total);
    });

    it('answers a page past the last one with the total and no ads', async () => {
      const { total } = await read(list, cheapest);

      expect(await read(list, `${cheapest}&limit=3&page=50`)).toEqual({ titles: [], total });
    });
  });

  it.each([
    ['listings', 'priceMax=5000', ['wanted 4000']],
    ['listings', 'sortBy=price&sortOrder=asc', ['wanted 4000', 'wanted without a budget']],
    ['listings', 'sortBy=price&sortOrder=desc', ['wanted 4000', 'wanted without a budget']],
    ['equipment', 'maxPrice=900&sortBy=price_asc', ['budget up to 900', 'budget from 200']],
    ['equipment', 'maxPrice=899', ['budget from 200']],
  ] as [ListName, string, string[]][])('/%s?%s reads what a wanted ad offers', async (list, query, titles) => {
    expect((await read(list, `dealType=WANTED&${query}`)).titles).toEqual(titles);
  });

  it.each([
    ['price_asc', ['wanted 100', 'wanted 4000']],
    ['price_desc', ['wanted 4000', 'wanted 100']],
  ])('/buses?sort=%s ends with the wanted ads that name no price', async (sort, priced) => {
    const wanted = (await read('buses', `sort=${sort}`)).titles.slice(SALES.length + RENTS.length);

    expect(wanted.slice(0, 2)).toEqual(priced);
    expect(wanted.slice(2).sort()).toEqual(['wanted at zero', 'wanted without a price']);
  });
});

describe('ads that lack what a list is sorted by (e2e)', () => {
  beforeAll(async () => {
    await createTestApp();
  });

  afterAll(closeTestApp);

  const firstTitle = async (path: string): Promise<string> =>
    (await request(getApp().getHttpServer()).get(`/api/${path}`).expect(200)).body.items[0].title;

  it('come last, also from the highest down', async () => {
    const prisma = getPrisma();
    const ownerId = (await registerUser()).user.id;
    const otherId = (await registerUser()).user.id;
    const ad = (title: string) => ({ title, slug: `lack-${title}`, description: 'Lack', status: 'ACTIVE' as const });
    const car = { sellerId: ownerId, make: 'Toyota', model: 'Camry', year: 2020, price: 5000 };
    const equipment = { userId: ownerId, equipmentType: 'CRANE' as const, price: 5000 };
    const { id: wilayaId, governorateId } = await prisma.wilaya.findFirstOrThrow();
    const operator = { operatorType: 'DRIVER' as const, governorateId, wilayaId };
    await prisma.listing.createMany({ data: [{ ...ad('has'), ...car, mileage: 10 }, { ...ad('lacks'), ...car }] });
    await prisma.equipmentListing.createMany({ data: [{ ...ad('has'), ...equipment, year: 2001 }, { ...ad('lacks'), ...equipment }] });
    await prisma.operatorListing.createMany({
      data: [
        { ...ad('has'), ...operator, userId: ownerId, dailyRate: 15 },
        { ...ad('lacks'), ...operator, userId: otherId, hourlyRate: 3 },
      ],
    });

    expect(await firstTitle('listings?sortBy=mileage&sortOrder=desc')).toBe('has');
    expect(await firstTitle('equipment?sortBy=year_desc')).toBe('has');
    expect(await firstTitle('operators?sortBy=dailyRate&sortOrder=desc')).toBe('has');
  });
});
