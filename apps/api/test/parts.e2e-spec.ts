import request from 'supertest';
import { createTestApp, closeTestApp, getApp, registerUser } from './setup';
import { freshImageUrl } from './helpers/test-images';

beforeAll(async () => { await createTestApp(); });
afterAll(async () => { await closeTestApp(); });

const validPart = {
  title: 'Engine Oil Filter Toyota',
  description: 'Original Toyota oil filter, fits Camry 2018-2023 models perfectly',
  partCategory: 'ENGINE',
  condition: 'NEW',
  price: 5,
  isOriginal: true,
  compatibleMakes: ['Toyota'],
  governorateId: 1,
  wilayaId: 1,
  contactPhone: '+96899001122',
  dealType: 'SALE',
  get images() { return [freshImageUrl('oil-filter')]; },
};

describe('Parts API (e2e)', () => {
  describe('POST /api/parts', () => {
    it('should create a spare part', async () => {
      const { accessToken } = await registerUser();
      const res = await request(getApp().getHttpServer())
        .post('/api/parts')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(validPart)
        .expect(201);

      expect(res.body.id).toBeDefined();
      expect(res.body.title).toBe(validPart.title);
      expect(res.body.partCategory).toBe('ENGINE');
    });

    it('should reject without auth', async () => {
      await request(getApp().getHttpServer())
        .post('/api/parts')
        .send(validPart)
        .expect(401);
    });

    it('should reject invalid partCategory', async () => {
      const { accessToken } = await registerUser();
      await request(getApp().getHttpServer())
        .post('/api/parts')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ ...validPart, partCategory: 'INVALID' })
        .expect(400);
    });

    it('should reject missing title', async () => {
      const { accessToken } = await registerUser();
      const { title, ...noTitle } = validPart;
      await request(getApp().getHttpServer())
        .post('/api/parts')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(noTitle)
        .expect(400);
    });
  });

  describe('GET /api/parts', () => {
    it('should list parts with pagination', async () => {
      const res = await request(getApp().getHttpServer())
        .get('/api/parts')
        .expect(200);

      expect(res.body.items).toBeInstanceOf(Array);
      expect(res.body.meta).toBeDefined();
    });

    it('should filter by partCategory', async () => {
      const { accessToken } = await registerUser();
      await request(getApp().getHttpServer())
        .post('/api/parts')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(validPart);

      const res = await request(getApp().getHttpServer())
        .get('/api/parts?partCategory=ENGINE')
        .expect(200);

      expect(res.body.items.length).toBeGreaterThanOrEqual(1);
      res.body.items.forEach((p: any) => expect(p.partCategory).toBe('ENGINE'));
    });

    it('should support search', async () => {
      const res = await request(getApp().getHttpServer())
        .get('/api/parts?search=Toyota')
        .expect(200);

      expect(res.body.items).toBeInstanceOf(Array);
    });
  });

  describe('GET /api/parts/:id', () => {
    it('should return part by id', async () => {
      const { accessToken } = await registerUser();
      const created = await request(getApp().getHttpServer())
        .post('/api/parts')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(validPart);

      const res = await request(getApp().getHttpServer())
        .get(`/api/parts/${created.body.id}`)
        .expect(200);

      expect(res.body.id).toBe(created.body.id);
    });

    it('should 404 for non-existent part', async () => {
      await request(getApp().getHttpServer())
        .get('/api/parts/00000000-0000-0000-0000-000000000000')
        .expect(404);
    });

    it('should include seller info', async () => {
      const { accessToken } = await registerUser();
      const created = await request(getApp().getHttpServer())
        .post('/api/parts')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(validPart);

      const res = await request(getApp().getHttpServer())
        .get(`/api/parts/${created.body.id}`)
        .expect(200);

      expect(res.body.seller || res.body.user).toBeDefined();
    });
  });

  describe('PATCH /api/parts/:id', () => {
    it('should update own part', async () => {
      const { accessToken } = await registerUser();
      const created = await request(getApp().getHttpServer())
        .post('/api/parts')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(validPart);

      const res = await request(getApp().getHttpServer())
        .patch(`/api/parts/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ price: 10 })
        .expect(200);

      expect(Number(res.body.price)).toBe(10);
    });

    it('should reject update by other user', async () => {
      const user1 = await registerUser();
      const user2 = await registerUser();

      const created = await request(getApp().getHttpServer())
        .post('/api/parts')
        .set('Authorization', `Bearer ${user1.accessToken}`)
        .send(validPart);

      await request(getApp().getHttpServer())
        .patch(`/api/parts/${created.body.id}`)
        .set('Authorization', `Bearer ${user2.accessToken}`)
        .send({ price: 1 })
        .expect(403);
    });

    it('should reject without auth', async () => {
      await request(getApp().getHttpServer())
        .patch('/api/parts/some-id')
        .send({ price: 1 })
        .expect(401);
    });

    it('should reject invalid PATCH payload with 400 (negative price, invalid quantity, or too short title)', async () => {
      const { accessToken } = await registerUser();
      const created = await request(getApp().getHttpServer())
        .post('/api/parts')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(validPart);

      await request(getApp().getHttpServer())
        .patch(`/api/parts/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ price: -10 })
        .expect(400);

      await request(getApp().getHttpServer())
        .patch(`/api/parts/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ quantity: 'INVALID_QUANTITY' })
        .expect(400);

      await request(getApp().getHttpServer())
        .patch(`/api/parts/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ title: 'ab' })
        .expect(400);
    });
  });

  describe('DELETE /api/parts/:id', () => {
    it('should delete own part', async () => {
      const { accessToken } = await registerUser();
      const created = await request(getApp().getHttpServer())
        .post('/api/parts')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(validPart);

      await request(getApp().getHttpServer())
        .delete(`/api/parts/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
    });

    it('should reject delete by other user', async () => {
      const user1 = await registerUser();
      const user2 = await registerUser();

      const created = await request(getApp().getHttpServer())
        .post('/api/parts')
        .set('Authorization', `Bearer ${user1.accessToken}`)
        .send(validPart);

      await request(getApp().getHttpServer())
        .delete(`/api/parts/${created.body.id}`)
        .set('Authorization', `Bearer ${user2.accessToken}`)
        .expect(403);
    });

    it('should reject without auth', async () => {
      await request(getApp().getHttpServer())
        .delete('/api/parts/some-id')
        .expect(401);
    });
  });
});

describe('Parts owner status commands (e2e)', () => {
  const createPart = async (dealType: 'SALE' | 'WANTED') => {
    const { accessToken } = await registerUser();
    const res = await request(getApp().getHttpServer())
      .post('/api/parts')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ ...validPart, dealType })
      .expect(201);
    const id: string = res.body.id;
    const version: number = res.body.version;
    return { accessToken, id, version };
  };

  const command = (token: string, id: string, name: 'archive' | 'restore' | 'mark-sold', version?: number) =>
    request(getApp().getHttpServer())
      .post(`/api/parts/${id}/${name}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ version });

  it('archives, restores and sells a SALE part, then refuses to edit or restore it', async () => {
    const { accessToken, id, version } = await createPart('SALE');

    const archived = await command(accessToken, id, 'archive', version).expect(201);
    expect(archived.body).toMatchObject({ status: 'ARCHIVED', version: version + 1 });
    const restored = await command(accessToken, id, 'restore', version + 1).expect(201);
    expect(restored.body).toMatchObject({ status: 'ACTIVE', version: version + 2 });
    const sold = await command(accessToken, id, 'mark-sold', version + 2).expect(201);
    expect(sold.body).toMatchObject({ status: 'SOLD', version: version + 3 });

    await request(getApp().getHttpServer())
      .patch(`/api/parts/${id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ title: 'Edited after the sale' })
      .expect(403);
    const refused = await command(accessToken, id, 'restore', version + 3).expect(400);
    expect(refused.body.code).toBe('INVALID_STATUS_TRANSITION');
  });

  it('stops and resumes a WANTED search, and refuses to mark it sold', async () => {
    const { accessToken, id, version } = await createPart('WANTED');

    await command(accessToken, id, 'archive', version).expect(201);
    await command(accessToken, id, 'restore', version + 1).expect(201);
    const refused = await command(accessToken, id, 'mark-sold', version + 2).expect(400);
    expect(refused.body.code).toBe('INVALID_STATUS_TRANSITION');
  });

  it('answers 409 to a stale version and 400 to a missing one, leaving the part ACTIVE', async () => {
    const { accessToken, id, version } = await createPart('SALE');

    await command(accessToken, id, 'archive', version + 5).expect(409);
    await command(accessToken, id, 'archive').expect(400);

    const current = await request(getApp().getHttpServer()).get(`/api/parts/${id}`).expect(200);
    expect(current.body).toMatchObject({ status: 'ACTIVE', version });
  });

  it('refuses another user and an anonymous caller', async () => {
    const { id, version } = await createPart('SALE');
    const stranger = await registerUser();

    await command(stranger.accessToken, id, 'archive', version).expect(403);
    await request(getApp().getHttpServer()).post(`/api/parts/${id}/archive`).send({ version }).expect(401);
  });
});
