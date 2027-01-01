import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { closeTestApp, createTestApp, getPrisma } from '../setup';
import { ENTITY_TYPES } from '../../src/common/constants/entity-types.constants';
import {
  CONTRACT_HEADERS,
  assertFavoriteCycle,
  assertInHomeFeed,
  assertVersionGate,
  createChainUser,
  getSeededLocation,
  relayOutboxAndWaitForSync,
} from './chain-helpers';
import { freshImageUrl } from '../helpers/test-images';

describe('Chain Test — Buses (Real Meilisearch + Contract Gate)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp({
      useRealMeili: true,
      enforceClientContract: true,
    });
  });

  afterAll(async () => {
    await closeTestApp();
  });

  it('full chain: gate -> old value 400 -> create -> list -> Meili search -> feed -> detail -> edit -> filter -> my -> favorites', async () => {
    const prisma = getPrisma();
    const { governorateId, wilayaId } = await getSeededLocation(prisma);
    const seller = await createChainUser(prisma);
    const uniqueToken = 'ChainBusCoaster77';

    await assertVersionGate(app, '/api/buses');

    // Invalid busType -> 400
    await request(app.getHttpServer())
      .post('/api/buses')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({
        title: `${uniqueToken} Bad`,
        description: 'Invalid bus type payload for chain test',
        dealType: 'SALE',
        busType: 'SPACESHIP_BUS',
        make: 'Toyota',
        model: 'Coaster',
        year: 2022,
        capacity: 30,
        price: 18000,
        governorateId,
        wilayaId,
      })
      .expect(400);

    // Invalid bus dealType WANTED -> 400
    await request(app.getHttpServer())
      .post('/api/buses')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({
        title: `${uniqueToken} Wanted`,
        description: 'Wanted bus should be rejected for buses section',
        dealType: 'WANTED',
        busType: 'COASTER',
        make: 'Toyota',
        model: 'Coaster',
        year: 2022,
        capacity: 30,
        governorateId,
        wilayaId,
      })
      .expect(400);

    // Invalid bus RENTAL + hasContract=true -> 400
    await request(app.getHttpServer())
      .post('/api/buses')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({
        title: `${uniqueToken} BadContract`,
        description: 'Rental bus cannot have operating contract',
        dealType: 'RENTAL',
        hasContract: true,
        busType: 'COASTER',
        make: 'Toyota',
        model: 'Coaster',
        year: 2022,
        capacity: 30,
        dailyPrice: 45,
        governorateId,
        wilayaId,
      })
      .expect(400);

    // Invalid parts dealType RENTAL -> 400
    await request(app.getHttpServer())
      .post('/api/parts')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({
        title: `${uniqueToken} BadPart`,
        description: 'Rental part should be rejected for parts section',
        partCategory: 'BRAKES',
        dealType: 'RENTAL',
        condition: 'NEW',
        price: 20,
        compatibleMakes: ['Toyota'],
        governorateId,
        wilayaId,
      })
      .expect(400);

    // Create with contract values
    const created = await request(app.getHttpServer())
      .post('/api/buses')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({
        title: `${uniqueToken} Sale`,
        description: 'Clean 30-seat bus ready for operation',
        dealType: 'SALE',
        hasContract: true,
        busType: 'COASTER',
        make: 'Toyota',
        model: 'Coaster',
        year: 2022,
        capacity: 30,
        mileage: 50000,
        condition: 'USED',
        contractType: 'SCHOOL',
        contractClient: 'مدرسة مسقط',
        contractMonthly: 500,
        contractDuration: 12,
        price: 18000,
        images: [freshImageUrl('bus')],
        governorateId,
        wilayaId,
      })
      .expect(201);

    const id: string = created.body.id;
    const version: number = created.body.version ?? 1;
    expect(id).toBeTruthy();

    // List filter
    const listed = await request(app.getHttpServer())
      .get('/api/buses?busType=COASTER&dealType=SALE')
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(listed.body.items.some((x: { id: string }) => x.id === id)).toBe(true);

    // Real outbox -> Bull -> Meilisearch + Home feed sync
    await relayOutboxAndWaitForSync(app, prisma, ENTITY_TYPES.BUS_LISTING, id);
    const searched = await request(app.getHttpServer())
      .get(`/api/search?q=${uniqueToken}&entityType=buses&dealType=SALE`)
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(searched.body.items.some((h: { id: string }) => h.id === id)).toBe(true);

    // Home feed (populated by real Bull feed-projection worker)
    await assertInHomeFeed(app, id);

    // Detail
    const detail = await request(app.getHttpServer())
      .get(`/api/buses/${id}`)
      .expect(200);
    expect(detail.body.busType).toBe('COASTER');

    // Edit
    await request(app.getHttpServer())
      .patch(`/api/buses/${id}`)
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({ busType: 'LARGE_BUS', version })
      .expect(200);

    // Real outbox -> Bull -> Meilisearch sync after edit
    await relayOutboxAndWaitForSync(app, prisma, ENTITY_TYPES.BUS_LISTING, id);
    const searchedAfter = await request(app.getHttpServer())
      .get(`/api/search?q=${uniqueToken}&entityType=buses`)
      .set(CONTRACT_HEADERS)
      .expect(200);
    const editedHit = searchedAfter.body.items.find((h: { id: string }) => h.id === id);
    expect(editedHit).toBeDefined();
    expect(editedHit.busType).toBe('LARGE_BUS');

    // Filter again
    const listedAfter = await request(app.getHttpServer())
      .get('/api/buses?busType=LARGE_BUS')
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(listedAfter.body.items.some((x: { id: string }) => x.id === id)).toBe(true);

    // My listings & favorites
    const myRes = await request(app.getHttpServer())
      .get('/api/buses/my')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .expect(200);
    expect(myRes.body.items.some((x: { id: string }) => x.id === id)).toBe(true);

    await assertFavoriteCycle(app, seller.accessToken, ENTITY_TYPES.BUS_LISTING, id);

    // Second bus: dealType RENTAL with hasContract=false -> list, search, and detail
    const rentBusCreated = await request(app.getHttpServer())
      .post('/api/buses')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({
        title: `${uniqueToken} RentNoContract`,
        description: 'Clean 30-seat rental bus without contract',
        dealType: 'RENTAL',
        hasContract: false,
        busType: 'COASTER',
        make: 'Toyota',
        model: 'Coaster',
        year: 2023,
        capacity: 30,
        mileage: 15000,
        dailyPrice: 55,
        images: [freshImageUrl('bus-rent')],
        governorateId,
        wilayaId,
      })
      .expect(201);
    const rentBusId: string = rentBusCreated.body.id;

    const rentListed = await request(app.getHttpServer())
      .get('/api/buses?dealType=RENTAL&hasContract=false')
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(rentListed.body.items.some((x: { id: string }) => x.id === rentBusId)).toBe(true);

    await relayOutboxAndWaitForSync(app, prisma, ENTITY_TYPES.BUS_LISTING, rentBusId);
    const rentSearched = await request(app.getHttpServer())
      .get(`/api/search?q=${uniqueToken}&entityType=buses&dealType=RENTAL`)
      .set(CONTRACT_HEADERS)
      .expect(200);
    const rentHit = rentSearched.body.items.find((h: { id: string }) => h.id === rentBusId);
    expect(rentHit).toBeDefined();
    expect(rentHit.dealType).toBe('RENTAL');
    expect(rentHit.hasContract).toBe(false);

    const rentDetail = await request(app.getHttpServer())
      .get(`/api/buses/${rentBusId}`)
      .expect(200);
    expect(rentDetail.body.dealType).toBe('RENTAL');
    expect(rentDetail.body.hasContract).toBe(false);
  });
});
