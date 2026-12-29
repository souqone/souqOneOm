import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { FeedProjectionService } from '../src/home-feed/feed-projection.service';
import { FeedEntityType } from '../src/home-feed/home-feed.constants';
import { closeTestApp, createTestApp, getApp, getPrisma, registerUser } from './setup';

const ROW_SIZE = 2;
const PRICE = 5000;
/** Further from the opened ad's price, so it ranks after the near one. */
const FAR_PRICE = 50000;

type SellerName = 'blocked' | 'other';
type Sellers = Record<SellerName, string>;

/** Newest first, which breaks a tie in the row. */
const ADS: { id: string; seller: SellerName; price: number }[] = [
  { id: 'opened', seller: 'other', price: PRICE },
  { id: 'blocked-near', seller: 'blocked', price: PRICE },
  { id: 'other-near', seller: 'other', price: PRICE },
  { id: 'blocked-far', seller: 'blocked', price: FAR_PRICE },
  { id: 'other-far', seller: 'other', price: FAR_PRICE },
];
const FULL_ROW = ['blocked-near', 'other-near'];
const ROW_WITHOUT_BLOCKED = ['other-near', 'other-far'];

const adsOf = (sellers: Sellers) =>
  ADS.map(({ id, seller, price }, index) => ({
    owner: sellers[seller],
    price,
    ad: {
      id,
      title: id,
      slug: id,
      description: 'Similar',
      status: 'ACTIVE' as const,
      createdAt: new Date(Date.UTC(2026, 0, ADS.length - index)),
    },
  }));

const SECTIONS: [string, FeedEntityType, (prisma: PrismaClient, sellers: Sellers) => Promise<unknown>][] = [
  ['listings', 'LISTING', (prisma, sellers) =>
    prisma.listing.createMany({
      data: adsOf(sellers).map(({ ad, owner, price }) => ({ ...ad, sellerId: owner, make: 'Toyota', model: 'Camry', year: 2020, price })),
    })],
  ['buses', 'BUS_LISTING', (prisma, sellers) =>
    prisma.busListing.createMany({
      data: adsOf(sellers).map(({ ad, owner, price }) => ({ ...ad, userId: owner, busType: 'COASTER', make: 'Toyota', model: 'Coaster', year: 2020, capacity: 30, price })),
    })],
  ['equipment', 'EQUIPMENT_LISTING', (prisma, sellers) =>
    prisma.equipmentListing.createMany({
      data: adsOf(sellers).map(({ ad, owner, price }) => ({ ...ad, userId: owner, equipmentType: 'CRANE', make: 'Liebherr', price })),
    })],
  ['parts', 'SPARE_PART', (prisma, sellers) =>
    prisma.sparePart.createMany({
      data: adsOf(sellers).map(({ ad, owner, price }) => ({ ...ad, sellerId: owner, partCategory: 'BRAKES', price })),
    })],
  ['services', 'CAR_SERVICE', (prisma, sellers) =>
    prisma.carService.createMany({
      data: adsOf(sellers).map(({ ad, owner, price }) => ({ ...ad, userId: owner, serviceType: 'TOWING', providerType: 'MOBILE', providerName: 'Similar', priceFrom: price })),
    })],
];

describe('similar ads for a viewer who blocked an account (e2e)', () => {
  let blockedSellerId: string;
  let otherSellerId: string;
  let blockerToken: string;
  let viewerToken: string;

  beforeAll(async () => {
    await createTestApp();
    blockedSellerId = (await registerUser()).user.id;
    otherSellerId = (await registerUser()).user.id;
    blockerToken = (await registerUser()).accessToken;
    viewerToken = (await registerUser()).accessToken;
  });

  afterAll(closeTestApp);

  const api = () => request(getApp().getHttpServer());

  const changeBlock = (method: 'post' | 'delete') =>
    api()[method](`/api/users/${blockedSellerId}/block`).set('Authorization', `Bearer ${blockerToken}`).expect(200);

  const similarRow = async (section: string, token?: string): Promise<string[]> => {
    const read = api().get(`/api/${section}/opened/similar?limit=${ROW_SIZE}`);
    const response = await (token ? read.set('Authorization', `Bearer ${token}`) : read).expect(200);
    return response.body.map(({ id }: { id: string }) => id);
  };

  it.each(SECTIONS)('/%s fills the row without the blocked account, for that viewer only', async (section, entityType, seed) => {
    await seed(getPrisma(), { blocked: blockedSellerId, other: otherSellerId });
    const projection = getApp().get(FeedProjectionService, { strict: false });
    for (const { id } of ADS) await projection.project(entityType, id);
    await changeBlock('post');

    // The blocker asks first and last: their row must neither fill the shared cache nor come from it.
    expect(await similarRow(section, blockerToken)).toEqual(ROW_WITHOUT_BLOCKED);
    expect(await similarRow(section)).toEqual(FULL_ROW);
    expect(await similarRow(section, viewerToken)).toEqual(FULL_ROW);
    expect(await similarRow(section, blockerToken)).toEqual(ROW_WITHOUT_BLOCKED);

    await changeBlock('delete');
    expect(await similarRow(section, blockerToken)).toEqual(FULL_ROW);
  });

  it('refuses a row longer than twelve', async () => {
    await api().get('/api/listings/opened/similar?limit=13').expect(400);
  });
});
