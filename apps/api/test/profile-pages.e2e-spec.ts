import request from 'supertest';
import { ListingStatus, NotificationType } from '@prisma/client';
import { createTestApp, closeTestApp, getApp, getPrisma, registerUser } from './setup';
import { BUS, OPERATOR, PART, seedAdLocation } from './helpers/ad-payloads';

/** What the profile pages read: my counts and filters, favorites pages, review summary, notification
 *  types and switches, and the seller page's operator card and block state. */

beforeAll(async () => {
  await createTestApp();
});
beforeEach(async () => {
  await seedAdLocation(getPrisma());
});
afterAll(async () => {
  await closeTestApp();
});

type Account = Awaited<ReturnType<typeof registerUser>>;

const http = () => request(getApp().getHttpServer());
const bearer = (account: Account) => ({ Authorization: `Bearer ${account.accessToken}` });

async function publish(account: Account, path: 'buses' | 'parts' | 'operators', payload: object): Promise<string> {
  const res = await http().post(`/api/${path}`).set(bearer(account)).send(payload).expect(201);
  return res.body.id;
}

/** A seller may not post the same part twice within five minutes, so each gets its own title. */
let partNumber = 0;
function publishPart(account: Account): Promise<string> {
  partNumber += 1;
  return publish(account, 'parts', { ...PART, title: `${PART.title} ${partNumber}` });
}

async function setPartStatus(id: string, status: ListingStatus) {
  await getPrisma().sparePart.update({ where: { id }, data: { status } });
}

describe('My listings (GET /users/me/listing-counts and the "my" lists)', () => {
  let owner: Account;
  let archivedPart: string;

  beforeEach(async () => {
    owner = await registerUser();
    await publish(owner, 'buses', BUS);
    await publishPart(owner);
    archivedPart = await publishPart(owner);
    await setPartStatus(archivedPart, 'ARCHIVED');
  });

  it('counts every section by status', async () => {
    const res = await http().get('/api/users/me/listing-counts').set(bearer(owner)).expect(200);

    expect(res.body.total).toBe(3);
    expect(res.body.sections.parts).toMatchObject({ total: 2, statuses: { ACTIVE: 1, ARCHIVED: 1, SOLD: 0 } });
    expect(res.body.sections.buses).toMatchObject({ total: 1, statuses: { ACTIVE: 1 } });
    expect(res.body.sections.cars).toMatchObject({ total: 0 });
  });

  it('refuses the counts without a session', async () => {
    await http().get('/api/users/me/listing-counts').expect(401);
  });

  it('keeps the parts list a plain array when no page is asked for, filtered by status', async () => {
    const all = await http().get('/api/parts/my').set(bearer(owner)).expect(200);
    const archived = await http().get('/api/parts/my?status=ARCHIVED').set(bearer(owner)).expect(200);

    expect(all.body).toHaveLength(2);
    expect(archived.body.map((part: { id: string }) => part.id)).toEqual([archivedPart]);
  });

  it('pages the parts list when asked', async () => {
    const res = await http().get('/api/parts/my?page=2&limit=1').set(bearer(owner)).expect(200);

    expect(res.body.items).toHaveLength(1);
    expect(res.body.meta).toEqual({ total: 2, page: 2, limit: 1, totalPages: 2 });
  });

  it('filters the buses list by status and deal type', async () => {
    const archived = await http().get('/api/buses/my?status=ARCHIVED').set(bearer(owner)).expect(200);
    const forSale = await http().get('/api/buses/my?dealType=SALE').set(bearer(owner)).expect(200);
    const forRent = await http().get('/api/buses/my?dealType=RENTAL').set(bearer(owner)).expect(200);

    expect(archived.body.meta.total).toBe(0);
    expect(forSale.body.meta.total).toBe(1);
    expect(forRent.body.meta.total).toBe(0);
  });

  it.each(['/api/parts/my', '/api/buses/my', '/api/equipment/my', '/api/services/my'])(
    'refuses an unknown status on %s',
    async (path) => {
      await http().get(`${path}?status=HIDDEN`).set(bearer(owner)).expect(400);
    },
  );
});

describe('Favorites pages (GET /favorites)', () => {
  it('drops hidden entries before paging, so the total matches the pages', async () => {
    const seller = await registerUser();
    const viewer = await registerUser();
    const ids: string[] = [];
    for (let day = 1; day <= 3; day += 1) {
      const id = await publishPart(seller);
      await getPrisma().favorite.create({
        data: { userId: viewer.user.id, entityType: 'SPARE_PART', entityId: id, createdAt: new Date(2026, 0, day) },
      });
      ids.push(id);
    }
    await setPartStatus(ids[1], 'ARCHIVED');

    const res = await http().get('/api/favorites?limit=1&page=2').set(bearer(viewer)).expect(200);

    expect(res.body.items.map((item: { entityId: string }) => item.entityId)).toEqual([ids[0]]);
    expect(res.body.meta).toEqual({ total: 2, page: 2, limit: 1, totalPages: 2 });
  });

  it('takes several types and caps the page size at 50', async () => {
    const seller = await registerUser();
    const viewer = await registerUser();
    const partId = await publishPart(seller);
    const busId = await publish(seller, 'buses', BUS);
    await http().post(`/api/favorites/SPARE_PART/${partId}`).set(bearer(viewer)).expect(201);
    await http().post(`/api/favorites/BUS_LISTING/${busId}`).set(bearer(viewer)).expect(201);

    const both = await http()
      .get('/api/favorites?type=SPARE_PART,BUS_LISTING&limit=500')
      .set(bearer(viewer))
      .expect(200);
    const parts = await http().get('/api/favorites?type=SPARE_PART').set(bearer(viewer)).expect(200);

    expect(both.body.meta).toMatchObject({ total: 2, limit: 50 });
    expect(parts.body.items.map((item: { entityId: string }) => item.entityId)).toEqual([partId]);
  });
});

describe('Reviews (GET and POST /reviews)', () => {
  it('sends the average, the count and the spread of every review behind the list', async () => {
    const seller = await registerUser();
    const reviewer = await registerUser();
    await getPrisma().review.createMany({
      data: [5, 4, 4].map((rating, index) => ({
        rating,
        entityType: 'USER' as const,
        entityId: `subject-${index}`,
        reviewerId: reviewer.user.id,
        revieweeId: seller.user.id,
      })),
    });

    const res = await http().get(`/api/reviews?userId=${seller.user.id}&limit=1`).expect(200);

    expect(res.body.items).toHaveLength(1);
    expect(res.body.meta.total).toBe(3);
    expect(res.body.summary).toEqual({
      averageRating: 4.3,
      reviewCount: 3,
      distribution: { 1: 0, 2: 0, 3: 0, 4: 2, 5: 1 },
    });
  });

  it('refuses a comment longer than 500 characters', async () => {
    const seller = await registerUser();
    const reviewer = await registerUser();

    const res = await http()
      .post('/api/reviews')
      .set(bearer(reviewer))
      .send({ rating: 5, comment: 'م'.repeat(501), entityType: 'USER', entityId: seller.user.id })
      .expect(400);

    expect(JSON.stringify(res.body.message)).toContain('500');
  });
});

describe('Notifications (GET /notifications and the push switches)', () => {
  it('filters the list by one or several types', async () => {
    const user = await registerUser();
    const types: NotificationType[] = ['MESSAGE', 'SYSTEM', 'LISTING_SOLD'];
    await getPrisma().notification.createMany({
      data: types.map((type) => ({ type, title: type, body: type, userId: user.user.id })),
    });

    const res = await http().get('/api/notifications?type=MESSAGE,SYSTEM').set(bearer(user)).expect(200);
    const unread = await http().get('/api/notifications?filter=unread&type=LISTING_SOLD').set(bearer(user)).expect(200);

    expect(res.body.items.map((item: { type: string }) => item.type).sort()).toEqual(['MESSAGE', 'SYSTEM']);
    expect(unread.body.meta.total).toBe(1);
  });

  it('refuses an unknown type', async () => {
    const user = await registerUser();

    await http().get('/api/notifications?type=NOISE').set(bearer(user)).expect(400);
  });

  it('starts both push switches on and saves a change', async () => {
    const user = await registerUser();

    const before = await http().get('/api/users/me').set(bearer(user)).expect(200);
    const saved = await http().patch('/api/users/me').set(bearer(user)).send({ pushMessagesEnabled: false }).expect(200);

    expect(before.body).toMatchObject({ pushMessagesEnabled: true, pushListingsEnabled: true });
    expect(saved.body).toMatchObject({ pushMessagesEnabled: false, pushListingsEnabled: true });
  });
});

describe('Seller page (GET /users/:id)', () => {
  it('names the operator card and tells the viewer they blocked this seller', async () => {
    const seller = await registerUser();
    const viewer = await registerUser();
    const cardId = await publish(seller, 'operators', OPERATOR);

    const before = await http().get(`/api/users/${seller.user.id}`).set(bearer(viewer)).expect(200);
    await http().post(`/api/users/${seller.user.id}/block`).set(bearer(viewer)).expect(200);
    const after = await http().get(`/api/users/${seller.user.id}`).set(bearer(viewer)).expect(200);

    expect(before.body).toMatchObject({ operatorListingId: cardId, isBlockedByMe: false });
    expect(after.body.isBlockedByMe).toBe(true);
  });

  it('has no operator card and no block for a visitor without a session', async () => {
    const seller = await registerUser();

    const res = await http().get(`/api/users/${seller.user.id}`).expect(200);

    expect(res.body).toMatchObject({ operatorListingId: null, isBlockedByMe: false });
  });
});
