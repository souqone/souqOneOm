import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { closeTestApp, createTestApp, getApp, getPrisma, registerUser } from './setup';

const ADS = 23;
const PAGE_SIZE = 5;
const CREATED_AT = new Date('2026-01-01T00:00:00.000Z');

type SeedSection = (prisma: PrismaClient, ownerId: string) => Promise<unknown>;

/** Ads that no sort can tell apart: one price, one date. */
const twins = (section: string) =>
  Array.from({ length: ADS }, (_, index) => ({
    title: `Twin ${index}`,
    slug: `twin-${section}-${index}`,
    description: 'Twin',
    status: 'ACTIVE' as const,
    createdAt: CREATED_AT,
  }));

const SECTIONS: [string, string, SeedSection][] = [
  ['listings', 'sortBy=price&sortOrder=asc', (prisma, sellerId) =>
    prisma.listing.createMany({
      data: twins('car').map((ad) => ({ ...ad, sellerId, make: 'Toyota', model: 'Camry', year: 2020, price: 5000 })),
    })],
  ['buses', 'sort=price_asc', (prisma, userId) =>
    prisma.busListing.createMany({
      data: twins('bus').map((ad) => ({ ...ad, userId, busType: 'COASTER', make: 'Toyota', model: 'Coaster', year: 2020, capacity: 30, price: 5000 })),
    })],
  ['equipment', 'sortBy=price_asc', (prisma, userId) =>
    prisma.equipmentListing.createMany({
      data: twins('equipment').map((ad) => ({ ...ad, userId, equipmentType: 'CRANE', price: 5000 })),
    })],
  ['parts', 'sortBy=price&sortOrder=asc', (prisma, sellerId) =>
    prisma.sparePart.createMany({
      data: twins('part').map((ad) => ({ ...ad, sellerId, partCategory: 'BRAKES', price: 50 })),
    })],
  ['services', '', (prisma, userId) =>
    prisma.carService.createMany({
      data: twins('service').map((ad) => ({ ...ad, userId, serviceType: 'TOWING', providerType: 'MOBILE', providerName: 'Twin' })),
    })],
];

describe('reading a list to its end when its ads tie on the sort (e2e)', () => {
  let ownerId: string;

  beforeAll(async () => {
    await createTestApp();
    ownerId = (await registerUser()).user.id;
  });

  afterAll(closeTestApp);

  const idsOfPage = async (list: string, sort: string, page: number): Promise<string[]> => {
    const response = await request(getApp().getHttpServer()).get(`/api/${list}?${sort}&limit=${PAGE_SIZE}&page=${page}`);
    return response.body.items.map(({ id }: { id: string }) => id);
  };

  it.each(SECTIONS)('/%s shows every ad once', async (list, sort, seed) => {
    await seed(getPrisma(), ownerId);

    const shown: string[] = [];
    for (let page = 1; page <= Math.ceil(ADS / PAGE_SIZE); page++) shown.push(...(await idsOfPage(list, sort, page)));

    expect(shown).toHaveLength(ADS);
    expect(new Set(shown).size).toBe(ADS);
  });
});
