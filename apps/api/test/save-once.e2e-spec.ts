import { randomUUID } from 'crypto';
import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import {
  closeTestApp,
  createTestApp,
  getPrisma,
  getValidListingPayload,
  registerUser,
} from './setup';
import {
  BUS,
  EQUIPMENT,
  LOCATION,
  OPERATOR,
  PART,
  SERVICE,
  seedAdLocation,
} from './helpers/ad-payloads';
import { freshImageUrl } from './helpers/test-images';

interface Section {
  path: string;
  payload: () => object | Promise<object>;
  adsOf: (userId: string) => Promise<number>;
}

const SECTIONS: Section[] = [
  {
    path: 'listings',
    payload: () => getValidListingPayload({ ...LOCATION, images: [freshImageUrl('car')] }),
    adsOf: (sellerId) => getPrisma().listing.count({ where: { sellerId } }),
  },
  {
    path: 'buses',
    payload: () => ({ ...BUS }),
    adsOf: (userId) => getPrisma().busListing.count({ where: { userId } }),
  },
  {
    path: 'equipment',
    payload: () => ({ ...EQUIPMENT }),
    adsOf: (userId) => getPrisma().equipmentListing.count({ where: { userId } }),
  },
  {
    path: 'parts',
    payload: () => ({ ...PART }),
    adsOf: (sellerId) => getPrisma().sparePart.count({ where: { sellerId } }),
  },
  {
    path: 'services',
    payload: () => ({ ...SERVICE }),
    adsOf: (userId) => getPrisma().carService.count({ where: { userId } }),
  },
  {
    path: 'operators',
    payload: () => ({ ...OPERATOR }),
    adsOf: (userId) => getPrisma().operatorListing.count({ where: { userId } }),
  },
];

describe('saving one draft twice (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
    await seedAdLocation(getPrisma());
  });

  afterAll(closeTestApp);

  const post = (token: string, path: string, body: object) =>
    request(app.getHttpServer())
      .post(`/api/${path}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  async function seller() {
    const { accessToken, user } = await registerUser();
    return { token: accessToken as string, id: user.id as string };
  }

  describe.each(SECTIONS)('$path', ({ path, payload, adsOf }) => {
    it('answers a repeated request with the ad the first one made', async () => {
      const { token, id } = await seller();
      const draft = { ...(await payload()), operationId: randomUUID() };

      const first = await post(token, path, draft);
      const again = await post(token, path, draft);

      expect([first.status, again.status]).toEqual([201, 201]);
      expect(again.body.id).toBe(first.body.id);
      expect(Object.keys(again.body).sort()).toEqual(Object.keys(first.body).sort());
      expect(await adsOf(id)).toBe(1);
    });

    it('makes one ad when the same request arrives several times at once', async () => {
      const { token, id } = await seller();
      const draft = { ...(await payload()), operationId: randomUUID() };

      const answers = await Promise.all([1, 2, 3, 4].map(() => post(token, path, draft)));

      expect(answers.map(({ status }) => status)).toEqual([201, 201, 201, 201]);
      expect(new Set(answers.map(({ body }) => body.id)).size).toBe(1);
      expect(await adsOf(id)).toBe(1);
    });
  });

  it('keeps one account’s operation id out of another’s', async () => {
    const operationId = randomUUID();
    const first = await seller();
    const second = await seller();

    const mine = await post(first.token, 'parts', { ...PART, operationId });
    const theirs = await post(second.token, 'parts', { ...PART, operationId });

    expect([mine.status, theirs.status]).toEqual([201, 201]);
    expect(theirs.body.id).not.toBe(mine.body.id);
  });

  it('does not count a refused request as saved', async () => {
    const { token, id } = await seller();
    const operationId = randomUUID();

    const refused = await post(token, 'parts', { ...PART, images: [], operationId });
    const corrected = await post(token, 'parts', { ...PART, operationId });

    expect([refused.status, corrected.status]).toEqual([400, 201]);
    expect(await getPrisma().sparePart.count({ where: { sellerId: id } })).toBe(1);
  });

  it('refuses an operation id that is not a UUID', async () => {
    const { token } = await seller();

    const answer = await post(token, 'parts', { ...PART, operationId: 'draft-1' });

    expect(answer.status).toBe(400);
  });
});
