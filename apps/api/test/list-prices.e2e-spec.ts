import request from 'supertest';
import { ListingType, PrismaClient } from '@prisma/client';
import { closeTestApp, createTestApp, getApp, getPrisma, registerUser } from './setup';

interface PricedAd {
  title: string;
  dealType: ListingType;
  price?: number;
  dailyPrice?: number;
  monthlyPrice?: number;
  budgetMin?: number;
  budgetMax?: number;
}

const RENTS: PricedAd[] = [
  { title: 'day 30', dealType: 'RENTAL', dailyPrice: 30, monthlyPrice: 700 },
  { title: 'day 12', dealType: 'RENTAL', dailyPrice: 12 },
  { title: 'month 450', dealType: 'RENTAL', monthlyPrice: 450 },
  { title: 'month 250', dealType: 'RENTAL', monthlyPrice: 250 },
];
const SALES: PricedAd[] = [
  { title: 'sale 9000', dealType: 'SALE', price: 9000 },
  { title: 'sale 300', dealType: 'SALE', price: 300 },
];

const written = (ad: PricedAd, section: string, index: number) => ({
  ...ad,
  slug: `price-${section}-${index}`,
  description: 'Priced',
  status: 'ACTIVE' as const,
});

const seedCars = (prisma: PrismaClient, sellerId: string) => {
  const wanted: PricedAd[] = [
    { title: 'wanted without a budget', dealType: 'WANTED', price: 0 },
    { title: 'wanted 4000', dealType: 'WANTED', price: 4000 },
  ];
  return prisma.listing.createMany({
    data: [...SALES, ...RENTS, ...wanted].map((ad, index) => ({
      ...written(ad, 'car', index),
      // The app sends 0 as the price of a rental, and an ad moved from sale to rent keeps its sale price.
      price: ad.price ?? (index % 2) * 8000,
      sellerId,
      make: 'Toyota',
      model: 'Camry',
      year: 2020,
    })),
  });
};

const seedBuses = (prisma: PrismaClient, userId: string) => {
  // New wanted buses are refused today; the column still lets one stand with no price.
  const wanted: PricedAd[] = [
    { title: 'wanted without a price', dealType: 'WANTED' },
    { title: 'wanted at zero', dealType: 'WANTED', price: 0 },
    { title: 'wanted 100', dealType: 'WANTED', price: 100 },
    { title: 'wanted 4000', dealType: 'WANTED', price: 4000 },
  ];
  return prisma.busListing.createMany({
    data: [...SALES, ...RENTS, ...wanted].map((ad, index) => ({
      ...written(ad, 'bus', index),
      // A rental may be stored with the daily rent 0 when only the monthly one is given.
      dailyPrice: ad.title === 'month 450' ? 0 : ad.dailyPrice,
      userId,
      busType: 'COASTER' as const,
      make: 'Toyota',
      model: 'Coaster',
      year: 2020,
      capacity: 30,
    })),
  });
};

const seedEquipment = (prisma: PrismaClient, userId: string) => {
  const wanted: PricedAd[] = [
    { title: 'budget up to 900', dealType: 'WANTED', budgetMin: 100, budgetMax: 900 },
    { title: 'budget from 200', dealType: 'WANTED', budgetMin: 200 },
  ];
  return prisma.equipmentListing.createMany({
    data: [...SALES, ...RENTS, ...wanted].map((ad, index) => ({
      ...written(ad, 'equipment', index),
      userId,
      equipmentType: 'CRANE' as const,
    })),
  });
};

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
    await seedCars(getPrisma(), ownerId);
    await seedBuses(getPrisma(), ownerId);
    await seedEquipment(getPrisma(), ownerId);
  });

  afterAll(closeTestApp);

  const read = async (list: ListName, query: string): Promise<{ titles: string[]; total: number }> => {
    const { body } = await request(getApp().getHttpServer()).get(`/api/${list}?${query}`).expect(200);
    return { titles: body.items.map(({ title }: { title: string }) => title), total: body.meta.total };
  };

  describe.each(PRICED_LISTS)('/%s', (list) => {
    const { min, max, cheapest, dearest } = LISTS[list];

    it.each([
      ['up to a daily rent', `${max}=12`, ['day 12']],
      ['just under a daily rent', `${max}=11`, []],
      ['from a rent that only a month reaches', `${min}=250`, ['month 250', 'month 450']],
      ['between a day and a month', `${min}=13&${max}=250`, ['day 30', 'month 250']],
    ])('keeps the rentals whose card is in the range: %s', async (_range, range, titles) => {
      const shown = await read(list, `dealType=RENTAL&${range}&${cheapest}`);

      expect(shown).toEqual({ titles, total: titles.length });
    });

    it('reads a price with no deal type as a sale price', async () => {
      expect((await read(list, `${max}=300`)).titles).toEqual(['sale 300']);
      expect((await read(list, `${min}=1&${dearest}`)).titles).toEqual(['sale 9000', 'sale 300']);
    });

    it('sorts the days first and then the months', async () => {
      expect((await read(list, `dealType=RENTAL&${cheapest}`)).titles).toEqual(['day 12', 'day 30', 'month 250', 'month 450']);
      expect((await read(list, `dealType=RENTAL&${dearest}`)).titles).toEqual(['day 30', 'day 12', 'month 450', 'month 250']);
    });

    it('sorts every deal type by its own price, sales first, across the pages', async () => {
      const titles: string[] = [];
      const { total } = await read(list, cheapest);
      for (let page = 1; page <= Math.ceil(total / 3); page++) {
        titles.push(...(await read(list, `${cheapest}&limit=3&page=${page}`)).titles);
      }

      expect(titles.slice(0, 6)).toEqual(['sale 300', 'sale 9000', 'day 12', 'day 30', 'month 250', 'month 450']);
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
