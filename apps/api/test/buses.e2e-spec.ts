import request from 'supertest';
import { createTestApp, closeTestApp, getApp, registerUser } from './setup';
import { testImageUrl, freshImageUrl } from './helpers/test-images';

beforeAll(async () => { await createTestApp(); });
afterAll(async () => { await closeTestApp(); });

const validBus = {
  title: 'Mercedes Sprinter School Bus for sale',
  description: 'Well-maintained school bus, recently serviced with new tires and AC',
  dealType: 'SALE',
  busType: 'SCHOOL_BUS',
  make: 'Mercedes',
  model: 'Sprinter',
  year: 2020,
  capacity: 30,
  mileage: 80000,
  fuelType: 'DIESEL',
  transmission: 'AUTOMATIC',
  condition: 'USED',
  price: 12000,
  governorateId: 1,
  wilayaId: 1,
  get images() { return [freshImageUrl('bus')]; },
};

describe('Buses API (e2e)', () => {
  // ─── Create ───
  describe('POST /api/buses', () => {
    it('should create a bus listing', async () => {
      const { accessToken } = await registerUser();
      const res = await request(getApp().getHttpServer())
        .post('/api/buses')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(validBus)
        .expect(201);

      expect(res.body.id).toBeDefined();
      expect(res.body.dealType).toBe('SALE');
      expect(res.body.busType).toBe('SCHOOL_BUS');
      expect(res.body.images).toHaveLength(1);
    });

    it('should reject bus create without images with fieldErrors images REQUIRED', async () => {
      const { accessToken } = await registerUser();
      const { images: _ignored, ...withoutImages } = validBus;
      const res = await request(getApp().getHttpServer())
        .post('/api/buses')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(withoutImages)
        .expect(400);

      expect(res.body.fieldErrors).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'images', code: 'REQUIRED' })]),
      );
    });

    it('should reject bus create with more than maxImages (11) -> 400', async () => {
      const { accessToken } = await registerUser();
      const tooMany = Array.from({ length: 11 }, (_, i) => testImageUrl(`bus-${i}`));
      await request(getApp().getHttpServer())
        .post('/api/buses')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ ...validBus, images: tooMany })
        .expect(400);
    });

    it('should reject without auth', async () => {
      await request(getApp().getHttpServer())
        .post('/api/buses')
        .send(validBus)
        .expect(401);
    });

    it('should reject invalid dealType', async () => {
      const { accessToken } = await registerUser();
      await request(getApp().getHttpServer())
        .post('/api/buses')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ ...validBus, dealType: 'INVALID' })
        .expect(400);
    });

    it('should reject invalid busType', async () => {
      const { accessToken } = await registerUser();
      await request(getApp().getHttpServer())
        .post('/api/buses')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ ...validBus, busType: 'INVALID' })
        .expect(400);
    });

    it('should reject missing required fields', async () => {
      const { accessToken } = await registerUser();
      await request(getApp().getHttpServer())
        .post('/api/buses')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ title: 'Short' })
        .expect(400);
    });
  });

  // ─── List ───
  describe('GET /api/buses', () => {
    it('should return paginated bus listings', async () => {
      const res = await request(getApp().getHttpServer())
        .get('/api/buses')
        .expect(200);

      expect(res.body.items).toBeInstanceOf(Array);
      expect(res.body.meta).toBeDefined();
    });

    it('should filter by busType', async () => {
      const { accessToken } = await registerUser();
      await request(getApp().getHttpServer())
        .post('/api/buses')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(validBus);

      const res = await request(getApp().getHttpServer())
        .get('/api/buses?busType=SCHOOL_BUS')
        .expect(200);

      res.body.items.forEach((b: any) => expect(b.busType).toBe('SCHOOL_BUS'));
    });

    it('should filter by dealType', async () => {
      const { accessToken } = await registerUser();
      await request(getApp().getHttpServer())
        .post('/api/buses')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(validBus);

      const res = await request(getApp().getHttpServer())
        .get('/api/buses?dealType=SALE')
        .expect(200);

      res.body.items.forEach((b: any) => expect(b.dealType).toBe('SALE'));
    });

    it('should support search', async () => {
      const res = await request(getApp().getHttpServer())
        .get('/api/buses?search=Mercedes')
        .expect(200);

      expect(res.body.items).toBeInstanceOf(Array);
    });
  });

  // ─── Get One ───
  describe('GET /api/buses/:id', () => {
    it('should return bus by id', async () => {
      const { accessToken } = await registerUser();
      const created = await request(getApp().getHttpServer())
        .post('/api/buses')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(validBus);

      const res = await request(getApp().getHttpServer())
        .get(`/api/buses/${created.body.id}`)
        .expect(200);

      expect(res.body.id).toBe(created.body.id);
    });

    it('should 404 for non-existent bus', async () => {
      await request(getApp().getHttpServer())
        .get('/api/buses/00000000-0000-0000-0000-000000000000')
        .expect(404);
    });

    it('should include user info', async () => {
      const { accessToken } = await registerUser();
      const created = await request(getApp().getHttpServer())
        .post('/api/buses')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(validBus);

      const res = await request(getApp().getHttpServer())
        .get(`/api/buses/${created.body.id}`)
        .expect(200);

      expect(res.body.user).toBeDefined();
    });
  });

  // ─── Visibility gate + privacy ───
  describe('GET /api/buses/:id - visibility and privacy', () => {
    it('hides an ARCHIVED listing from visitors (404) but not from its owner', async () => {
      const { accessToken } = await registerUser();
      const created = await request(getApp().getHttpServer())
        .post('/api/buses')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(validBus);

      await request(getApp().getHttpServer())
        .patch(`/api/buses/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ version: created.body.version, status: 'ARCHIVED' })
        .expect(200);

      await request(getApp().getHttpServer()).get(`/api/buses/${created.body.id}`).expect(404);
      await request(getApp().getHttpServer())
        .get(`/api/buses/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
    });

    it('never returns listing-level phone/whatsapp; contract fields only for signed-in users', async () => {
      const owner = await registerUser();
      const other = await registerUser();
      const created = await request(getApp().getHttpServer())
        .post('/api/buses')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send(validBus);

      const visitor = await request(getApp().getHttpServer()).get(`/api/buses/${created.body.id}`).expect(200);
      expect(visitor.body).not.toHaveProperty('contactPhone');
      expect(visitor.body).not.toHaveProperty('whatsapp');
      expect(visitor.body.user).not.toHaveProperty('phone');

      const member = await request(getApp().getHttpServer())
        .get(`/api/buses/${created.body.id}`)
        .set('Authorization', `Bearer ${other.accessToken}`)
        .expect(200);
      expect(member.body).not.toHaveProperty('contactPhone');
      expect(member.body).not.toHaveProperty('whatsapp');
    });
  });

  // ─── Update ───
  describe('PATCH /api/buses/:id', () => {
    it('should update own bus listing', async () => {
      const { accessToken } = await registerUser();
      const created = await request(getApp().getHttpServer())
        .post('/api/buses')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(validBus);

      const res = await request(getApp().getHttpServer())
        .patch(`/api/buses/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ version: created.body.version, price: 15000 })
        .expect(200);

      expect(Number(res.body.price)).toBe(15000);
    });

    it('should reject update by different user', async () => {
      const user1 = await registerUser();
      const user2 = await registerUser();

      const created = await request(getApp().getHttpServer())
        .post('/api/buses')
        .set('Authorization', `Bearer ${user1.accessToken}`)
        .send(validBus);

      await request(getApp().getHttpServer())
        .patch(`/api/buses/${created.body.id}`)
        .set('Authorization', `Bearer ${user2.accessToken}`)
        .send({ version: created.body.version, price: 1 })
        .expect(403);
    });

    it('should return 409 when the version is stale and bump version on success', async () => {
      const { accessToken } = await registerUser();
      const created = await request(getApp().getHttpServer())
        .post('/api/buses')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(validBus);
      const v = created.body.version;

      const ok = await request(getApp().getHttpServer())
        .patch(`/api/buses/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ version: v, price: 15000 })
        .expect(200);
      expect(ok.body.version).toBe(v + 1);

      await request(getApp().getHttpServer())
        .patch(`/api/buses/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ version: v, price: 16000 })
        .expect(409);
    });

    it('should reject without auth', async () => {
      await request(getApp().getHttpServer())
        .patch('/api/buses/some-id')
        .send({ price: 1 })
        .expect(401);
    });
  });

  // ─── Delete ───
  describe('DELETE /api/buses/:id', () => {
    it('should delete own bus listing', async () => {
      const { accessToken } = await registerUser();
      const created = await request(getApp().getHttpServer())
        .post('/api/buses')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(validBus);

      await request(getApp().getHttpServer())
        .delete(`/api/buses/${created.body.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
    });

    it('should reject deleting the last image of an ACTIVE bus -> 400', async () => {
      const { accessToken } = await registerUser();
      const created = await request(getApp().getHttpServer())
        .post('/api/buses')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(validBus)
        .expect(201);

      const imageId = created.body.images[0].id;
      const res = await request(getApp().getHttpServer())
        .delete(`/api/buses/images/${imageId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(400);

      expect(res.body.fieldErrors).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'images', code: 'REQUIRED' })]),
      );
    });

    it('should reject delete by different user', async () => {
      const user1 = await registerUser();
      const user2 = await registerUser();

      const created = await request(getApp().getHttpServer())
        .post('/api/buses')
        .set('Authorization', `Bearer ${user1.accessToken}`)
        .send(validBus);

      await request(getApp().getHttpServer())
        .delete(`/api/buses/${created.body.id}`)
        .set('Authorization', `Bearer ${user2.accessToken}`)
        .expect(403);
    });

    it('should reject without auth', async () => {
      await request(getApp().getHttpServer())
        .delete('/api/buses/some-id')
        .expect(401);
    });
  });
});
