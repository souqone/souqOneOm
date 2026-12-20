import request from 'supertest';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { createTestApp, getApp, closeTestApp } from './setup';

describe('NestJS 11 + Express 5 Parity (E2E)', () => {
  beforeAll(async () => {
    await createTestApp();
  }, 60000);

  afterAll(async () => {
    await closeTestApp();
  });

  describe('Express 5 query parser (extended) on all array query DTO params', () => {
    const cases: Array<{ path: string; param: string; values: [string, string] }> = [
      { path: '/api/v1/listings', param: 'conditions', values: ['USED', 'LIKE_NEW'] },
      { path: '/api/v1/listings', param: 'fuelType', values: ['PETROL', 'DIESEL'] },
      { path: '/api/v1/equipment', param: 'conditions', values: ['USED', 'LIKE_NEW'] },
      { path: '/api/v1/services', param: 'specializations', values: ['OIL_AND_FILTERS', 'GENERAL_MECHANICS'] },
    ];

    it.each(cases)(
      '$path?$param accepts bracket, repeated, and CSV forms with identical results and never 400',
      async ({ path, param, values: [a, b] }) => {
        const server = getApp().getHttpServer();
        const bracketRes = await request(server).get(`${path}?${param}[]=${a}&${param}[]=${b}`);
        const repeatedRes = await request(server).get(`${path}?${param}=${a}&${param}=${b}`);
        const csvRes = await request(server).get(`${path}?${param}=${a},${b}`);

        expect(bracketRes.status).toBe(200);
        expect(repeatedRes.status).toBe(200);
        expect(csvRes.status).toBe(200);
        expect(bracketRes.body).toEqual(repeatedRes.body);
        expect(repeatedRes.body).toEqual(csvRes.body);
      },
    );

    it('rejects unknown query params with 400 (forbidNonWhitelisted preserved)', async () => {
      const server = getApp().getHttpServer();
      const res = await request(server).get('/api/v1/listings?definitelyUnknownParam=1');
      expect(res.status).toBe(400);
    });
  });

  describe('Body parser 2mb limit preserved', () => {
    const TWO_MB = 2 * 1024 * 1024;
    const prefix = '{"email":"limit@example.com","password":"';
    const suffix = '"}';
    const overhead = Buffer.byteLength(prefix + suffix);

    it('accepts a JSON body of 2mb - 1 bytes (does not return 413)', async () => {
      const server = getApp().getHttpServer();
      const body = prefix + 'a'.repeat(TWO_MB - 1 - overhead) + suffix;
      const res = await request(server)
        .post('/api/v1/auth/login')
        .set('Content-Type', 'application/json')
        .send(body);
      expect(res.status).not.toBe(413);
    });

    it('rejects a JSON body of 2mb + 1 bytes with 413 Payload Too Large', async () => {
      const server = getApp().getHttpServer();
      const body = prefix + 'a'.repeat(TWO_MB + 1 - overhead) + suffix;
      const res = await request(server)
        .post('/api/v1/auth/login')
        .set('Content-Type', 'application/json')
        .send(body);
      expect(res.status).toBe(413);
    });
  });

  describe('Terminus 11 health and Swagger 11 document build', () => {
    it('GET /api/v1/health/live returns 200', async () => {
      const res = await request(getApp().getHttpServer()).get('/api/v1/health/live');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('up');
    });

    it('Swagger 11 creates OpenAPI document without throwing', () => {
      const config = new DocumentBuilder().setTitle('Test').setVersion('1.0').build();
      const doc = SwaggerModule.createDocument(getApp(), config);
      expect(doc.openapi).toBeDefined();
      expect(doc.paths).toBeDefined();
    });
  });
});
