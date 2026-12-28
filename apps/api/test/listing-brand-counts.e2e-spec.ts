import request from 'supertest';
import { ListingStatus } from '@prisma/client';
import { closeTestApp, createTestApp, getApp, getPrisma, registerUser } from './setup';

describe('GET /listings/brand-counts (e2e)', () => {
  let viewerToken: string;

  beforeAll(async () => {
    await createTestApp();
    const sellerId = (await registerUser()).user.id;
    const blockedId = (await registerUser()).user.id;
    const viewer = await registerUser();
    viewerToken = viewer.accessToken;
    await getPrisma().userBlock.create({ data: { blockerId: viewer.user.id, blockedId } });

    const ads: { make: string; status?: ListingStatus; hiddenByOwnerStatus?: boolean; hiddenByModeration?: boolean; sellerId?: string }[] = [
      { make: 'Toyota' },
      { make: 'Toyota' },
      { make: 'Toyota', status: 'DRAFT' },
      { make: 'Toyota', status: 'SOLD' },
      { make: 'Toyota', hiddenByOwnerStatus: true },
      { make: 'Toyota', hiddenByModeration: true },
      { make: 'Nissan' },
      { make: 'Nissan', sellerId: blockedId },
      { make: 'Kia', status: 'ARCHIVED' },
    ];
    await getPrisma().listing.createMany({
      data: ads.map((ad, index) => ({
        title: `ad ${index}`,
        slug: `brand-count-${index}`,
        description: 'Counted',
        model: 'Any',
        year: 2020,
        price: 1000,
        status: 'ACTIVE' as const,
        sellerId,
        ...ad,
      })),
    });
  });

  afterAll(closeTestApp);

  const get = (path: string, token?: string) => {
    const call = request(getApp().getHttpServer()).get(`/api/${path}`);
    return (token ? call.set('Authorization', `Bearer ${token}`) : call).expect(200);
  };

  const counts = async (token?: string) => {
    const { body } = await get('listings/brand-counts', token);
    return Object.fromEntries(body.items.map(({ make, count }: { make: string; count: number }) => [make, count]));
  };

  it('counts only the ads a visitor is shown', async () => {
    expect(await counts()).toEqual({ Toyota: 2, Nissan: 2 });
  });

  it('leaves out the sellers the viewer has blocked', async () => {
    expect(await counts(viewerToken)).toEqual({ Toyota: 2, Nissan: 1 });
  });

  it.each(['Toyota', 'Nissan'])('gives %s the number its list gives', async (make) => {
    const { body } = await get(`listings?make=${make}`);

    expect((await counts())[make]).toBe(body.meta.total);
  });
});
