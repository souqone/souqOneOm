import request from 'supertest';
import { io, Socket } from 'socket.io-client';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  createTestApp,
  getApp,
  closeTestApp,
  registerUser,
  getTestBrandAndModel,
} from './setup';

describe('NestJS 11 + Express 5 Parity (E2E)', () => {
  beforeAll(async () => {
    await createTestApp();
  }, 60000);

  afterAll(async () => {
    await closeTestApp();
  });

  describe('Express 5 query parser (extended) on all array query DTO params', () => {
    let prisma: PrismaService;
    let ownerId = '';
    const seededListingIds: string[] = [];
    const seededEquipmentIds: string[] = [];
    const seededServiceIds: string[] = [];
    const matchIds: Record<string, string[]> = {};
    const nonMatchIds: Record<string, string> = {};

    beforeAll(async () => {
      prisma = getApp().get(PrismaService);
      const owner = await registerUser();
      ownerId = owner.user.id;
      const { brandId, carModelId } = await getTestBrandAndModel();
      const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      const listingMatch = await prisma.listing.create({
        data: {
          title: `D2 Query Match Car ${suffix}`,
          slug: `d2-match-car-${suffix}`,
          description: 'Seeded car matching USED and PETROL filters',
          make: 'Toyota',
          model: 'Camry',
          dealType: 'SALE',
          condition: 'USED',
          fuelType: 'PETROL',
          transmission: 'AUTOMATIC',
          bodyType: 'SEDAN',
          driveType: 'FWD',
          year: 2022,
          price: 9000,
          mileage: 10000,
          governorateId: 1,
          wilayaId: 1,
          brandId,
          carModelId,
          sellerId: ownerId,
          status: 'ACTIVE',
        },
      });
      const listingMatch2 = await prisma.listing.create({
        data: {
          title: `D2 Query Match2 Car ${suffix}`,
          slug: `d2-match2-car-${suffix}`,
          description: 'Seeded car matching LIKE_NEW and DIESEL filters',
          make: 'Toyota',
          model: 'Hilux',
          dealType: 'SALE',
          condition: 'LIKE_NEW',
          fuelType: 'DIESEL',
          transmission: 'AUTOMATIC',
          bodyType: 'SEDAN',
          driveType: 'FWD',
          year: 2023,
          price: 11000,
          mileage: 5000,
          governorateId: 1,
          wilayaId: 1,
          brandId,
          carModelId,
          sellerId: ownerId,
          status: 'ACTIVE',
        },
      });
      const listingOther = await prisma.listing.create({
        data: {
          title: `D2 Query Other Car ${suffix}`,
          slug: `d2-other-car-${suffix}`,
          description: 'Seeded car not matching USED/LIKE_NEW or PETROL/DIESEL',
          make: 'Toyota',
          model: 'Corolla',
          dealType: 'SALE',
          condition: 'NEW',
          fuelType: 'ELECTRIC',
          transmission: 'AUTOMATIC',
          bodyType: 'SEDAN',
          driveType: 'FWD',
          year: 2024,
          price: 15000,
          mileage: 0,
          governorateId: 1,
          wilayaId: 1,
          brandId,
          carModelId,
          sellerId: ownerId,
          status: 'ACTIVE',
        },
      });
      seededListingIds.push(listingMatch.id, listingMatch2.id, listingOther.id);
      matchIds['/api/listings:conditions'] = [listingMatch.id, listingMatch2.id];
      nonMatchIds['/api/listings:conditions'] = listingOther.id;
      matchIds['/api/listings:fuelType'] = [listingMatch.id, listingMatch2.id];
      nonMatchIds['/api/listings:fuelType'] = listingOther.id;

      const eqMatch = await prisma.equipmentListing.create({
        data: {
          title: `D2 Query Match Equip ${suffix}`,
          slug: `d2-match-eq-${suffix}`,
          description: 'Seeded equipment matching USED condition',
          equipmentType: 'EXCAVATOR',
          dealType: 'SALE',
          condition: 'USED',
          make: 'Caterpillar',
          model: '320D',
          year: 2020,
          price: 20000,
          governorateId: 1,
          wilayaId: 1,
          userId: ownerId,
          status: 'ACTIVE',
        },
      });
      const eqMatch2 = await prisma.equipmentListing.create({
        data: {
          title: `D2 Query Match2 Equip ${suffix}`,
          slug: `d2-match2-eq-${suffix}`,
          description: 'Seeded equipment matching LIKE_NEW condition',
          equipmentType: 'EXCAVATOR',
          dealType: 'SALE',
          condition: 'LIKE_NEW',
          make: 'Volvo',
          model: 'EC220',
          year: 2022,
          price: 25000,
          governorateId: 1,
          wilayaId: 1,
          userId: ownerId,
          status: 'ACTIVE',
        },
      });
      const eqOther = await prisma.equipmentListing.create({
        data: {
          title: `D2 Query Other Equip ${suffix}`,
          slug: `d2-other-eq-${suffix}`,
          description: 'Seeded equipment not matching USED/LIKE_NEW',
          equipmentType: 'EXCAVATOR',
          dealType: 'SALE',
          condition: 'NEW',
          make: 'Komatsu',
          model: 'PC200',
          year: 2024,
          price: 35000,
          governorateId: 1,
          wilayaId: 1,
          userId: ownerId,
          status: 'ACTIVE',
        },
      });
      seededEquipmentIds.push(eqMatch.id, eqMatch2.id, eqOther.id);
      matchIds['/api/equipment:conditions'] = [eqMatch.id, eqMatch2.id];
      nonMatchIds['/api/equipment:conditions'] = eqOther.id;

      const srvMatch = await prisma.carService.create({
        data: {
          title: `D2 Query Match Service ${suffix}`,
          slug: `d2-match-srv-${suffix}`,
          description: 'Seeded service matching OIL_AND_FILTERS specialization',
          serviceType: 'MAINTENANCE',
          providerType: 'WORKSHOP',
          providerName: 'D2 Match Garage',
          specializations: ['OIL_AND_FILTERS'],
          workingDays: ['SUNDAY', 'MONDAY'],
          priceFrom: 15,
          governorateId: 1,
          wilayaId: 1,
          userId: ownerId,
          status: 'ACTIVE',
        },
      });
      const srvMatch2 = await prisma.carService.create({
        data: {
          title: `D2 Query Match2 Service ${suffix}`,
          slug: `d2-match2-srv-${suffix}`,
          description: 'Seeded service matching GENERAL_MECHANICS specialization',
          serviceType: 'MAINTENANCE',
          providerType: 'WORKSHOP',
          providerName: 'D2 Match2 Garage',
          specializations: ['GENERAL_MECHANICS'],
          workingDays: ['SUNDAY', 'MONDAY'],
          priceFrom: 20,
          governorateId: 1,
          wilayaId: 1,
          userId: ownerId,
          status: 'ACTIVE',
        },
      });
      const srvOther = await prisma.carService.create({
        data: {
          title: `D2 Query Other Service ${suffix}`,
          slug: `d2-other-srv-${suffix}`,
          description: 'Seeded service not matching OIL_AND_FILTERS/GENERAL_MECHANICS',
          serviceType: 'CLEANING',
          providerType: 'COMPANY',
          providerName: 'D2 Other Detailing',
          specializations: ['NANO_CERAMIC'],
          workingDays: ['SUNDAY'],
          priceFrom: 50,
          governorateId: 1,
          wilayaId: 1,
          userId: ownerId,
          status: 'ACTIVE',
        },
      });
      seededServiceIds.push(srvMatch.id, srvMatch2.id, srvOther.id);
      matchIds['/api/services:specializations'] = [srvMatch.id, srvMatch2.id];
      nonMatchIds['/api/services:specializations'] = srvOther.id;
    });

    afterAll(async () => {
      if (seededListingIds.length > 0) {
        await prisma.listing.deleteMany({ where: { id: { in: seededListingIds } } });
      }
      if (seededEquipmentIds.length > 0) {
        await prisma.equipmentListing.deleteMany({ where: { id: { in: seededEquipmentIds } } });
      }
      if (seededServiceIds.length > 0) {
        await prisma.carService.deleteMany({ where: { id: { in: seededServiceIds } } });
      }
    });

    const cases: Array<{ path: string; param: string; values: [string, string] }> = [
      { path: '/api/listings', param: 'conditions', values: ['USED', 'LIKE_NEW'] },
      { path: '/api/listings', param: 'fuelType', values: ['PETROL', 'DIESEL'] },
      { path: '/api/equipment', param: 'conditions', values: ['USED', 'LIKE_NEW'] },
      { path: '/api/services', param: 'specializations', values: ['OIL_AND_FILTERS', 'GENERAL_MECHANICS'] },
    ];

    it.each(cases)(
      '$path?$param accepts bracket, repeated, and CSV forms with identical filtered results and never 400',
      async ({ path, param, values: [a, b] }) => {
        const server = getApp().getHttpServer();
        const key = `${path}:${param}`;
        const expectedIds = matchIds[key];
        const excludedId = nonMatchIds[key];

        const bracketRes = await request(server).get(`${path}?${param}[]=${a}&${param}[]=${b}&limit=50`);
        const repeatedRes = await request(server).get(`${path}?${param}=${a}&${param}=${b}&limit=50`);
        const csvRes = await request(server).get(`${path}?${param}=${a},${b}&limit=50`);

        expect(bracketRes.status).toBe(200);
        expect(repeatedRes.status).toBe(200);
        expect(csvRes.status).toBe(200);
        expect(bracketRes.body).toEqual(repeatedRes.body);
        expect(repeatedRes.body).toEqual(csvRes.body);

        for (const res of [bracketRes, repeatedRes, csvRes]) {
          const items: Array<{ id: string }> = res.body.items;
          for (const expectedId of expectedIds) {
            expect(items.some((item) => item.id === expectedId)).toBe(true);
          }
          expect(items.some((item) => item.id === excludedId)).toBe(false);
        }
      },
    );

    it('rejects unknown query params with 400 (forbidNonWhitelisted preserved)', async () => {
      const server = getApp().getHttpServer();
      const res = await request(server).get('/api/listings?definitelyUnknownParam=1');
      expect(res.status).toBe(400);
    });
  });

  describe('Body parser 2mb limit preserved', () => {
    const TWO_MB = 2 * 1024 * 1024;
    const prefix = '{"email":"not-an-email","password":"';
    const suffix = '"}';
    const overhead = Buffer.byteLength(prefix + suffix);

    it('accepts a JSON body of 2mb - 1 bytes (returns 400 validation error, not 413)', async () => {
      const server = getApp().getHttpServer();
      const body = prefix + 'a'.repeat(TWO_MB - 1 - overhead) + suffix;
      const res = await request(server)
        .post('/api/auth/login')
        .set('Content-Type', 'application/json')
        .send(body);
      expect(res.status).toBe(400);
    });

    it('rejects a JSON body of 2mb + 1 bytes with 413 Payload Too Large', async () => {
      const server = getApp().getHttpServer();
      const body = prefix + 'a'.repeat(TWO_MB + 1 - overhead) + suffix;
      const res = await request(server)
        .post('/api/auth/login')
        .set('Content-Type', 'application/json')
        .send(body);
      expect(res.status).toBe(413);
    });
  });

  describe('Terminus 11 health and Swagger 11 document build', () => {
    it('GET /health/live returns 200', async () => {
      const res = await request(getApp().getHttpServer()).get('/health/live');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('up');
    });

    it('Swagger 11 creates OpenAPI document with real app routes without throwing', () => {
      const config = new DocumentBuilder().setTitle('Test').setVersion('1.0').build();
      const doc = SwaggerModule.createDocument(getApp(), config);
      expect(doc.openapi).toBeDefined();
      expect(doc.paths['/api/listings']?.get).toBeDefined();
    });
  });

  describe('Socket.IO chat gateway mounts', () => {
    let url = '';
    const activeSockets: Socket[] = [];

    beforeAll(async () => {
      await getApp().listen(0);
      const rawUrl = await getApp().getUrl();
      url = rawUrl.replace('[::1]', '127.0.0.1');
    });

    afterEach(() => {
      while (activeSockets.length > 0) {
        const s = activeSockets.pop();
        s?.disconnect();
      }
    });

    it('rejects unauthenticated client via handleConnection with io server disconnect (not 404/connect_error)', async () => {
      const socket = io(`${url}/chat`, { reconnection: false });
      activeSockets.push(socket);

      const reason = await new Promise<string>((resolve, reject) => {
        socket.on('disconnect', (r) => resolve(r));
        socket.on('connect_error', (err) => {
          reject(new Error(`Expected gateway mount + disconnect, got connect_error: ${err.message}`));
        });
      });

      expect(reason).toBe('io server disconnect');
    });

    it('connects authenticated client to /chat namespace and stays connected after 500ms', async () => {
      const seller = await registerUser();
      const socket = io(`${url}/chat`, {
        reconnection: false,
        auth: { token: seller.accessToken },
      });
      activeSockets.push(socket);

      await new Promise<void>((resolve, reject) => {
        socket.on('connect', () => resolve());
        socket.on('connect_error', (err) => {
          reject(new Error(`Authenticated socket connect_error: ${err.message}`));
        });
      });

      await new Promise<void>((resolve) => setTimeout(resolve, 500));
      expect(socket.connected).toBe(true);
    });
  });
});
