import request from 'supertest';
import { closeTestApp, createTestApp, getApp, registerAdmin, registerUser } from './setup';

describe('GET /admin/similar/stats (e2e)', () => {
  beforeAll(async () => {
    await createTestApp();
  });

  afterAll(closeTestApp);

  const read = (token?: string, query = '') => {
    const get = request(getApp().getHttpServer()).get(`/api/admin/similar/stats${query}`);
    return token ? get.set('Authorization', `Bearer ${token}`) : get;
  };

  it('is for admins only', async () => {
    await read().expect(401);
    await read((await registerUser()).accessToken).expect(403);

    const { body } = await read((await registerAdmin()).accessToken).expect(200);

    expect(body).toMatchObject({ servings: [], positions: [], nextStages: { impressions: 0, opens: 0 } });
  });

  it('reads at most half a year', async () => {
    const admin = (await registerAdmin()).accessToken;

    await read(admin, '?weeks=26').expect(200);
    await read(admin, '?weeks=27').expect(400);
  });
});
