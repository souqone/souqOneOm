import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp, closeTestApp } from './setup';

describe('Locations (E2E)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await closeTestApp();
  });

  // ══════════════════════════════════════════════
  // Phase 5 — E2E API Tests (LocationsController)
  // ══════════════════════════════════════════════

  describe('Phase 5 — LocationsController Endpoints', () => {
    it('GET /api/locations/governorates — should return list of active governorates', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/locations/governorates')
        .expect(200);

      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBeGreaterThanOrEqual(11);

      const muscat = res.body.find((g: any) => g.nameEn === 'Muscat');
      expect(muscat).toBeDefined();
      expect(muscat).toMatchObject({
        nameAr: 'مسقط',
        nameEn: 'Muscat',
        isActive: true,
      });
    });

    it('GET /api/locations/wilayas?governorateId=... — should return wilayas for given governorate', async () => {
      // 1. Get Muscat id
      const govRes = await request(app.getHttpServer())
        .get('/api/locations/governorates')
        .expect(200);

      const muscat = govRes.body.find((g: any) => g.nameEn === 'Muscat');
      expect(muscat).toBeDefined();

      // 2. Fetch its wilayas
      const res = await request(app.getHttpServer())
        .get(`/api/locations/wilayas?governorateId=${muscat.id}`)
        .expect(200);

      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBeGreaterThanOrEqual(6);

      const seeb = res.body.find((w: any) => w.nameAr === 'السيب');
      expect(seeb).toBeDefined();
      expect(seeb.governorateId).toBe(muscat.id);
    });

    it('GET /api/locations/wilayas — should return 400 if governorateId query param is missing', async () => {
      await request(app.getHttpServer())
        .get('/api/locations/wilayas')
        .expect(400);
    });

    it('GET /api/locations/wilayas?governorateId=abc — should return 400 for non-numeric governorateId', async () => {
      await request(app.getHttpServer())
        .get('/api/locations/wilayas?governorateId=abc')
        .expect(400);
    });

    it('GET /api/locations/wilayas?governorateId=99999 — should return empty array for non-existent governorate', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/locations/wilayas?governorateId=99999')
        .expect(200);

      expect(res.body).toEqual([]);
    });
  });
});
