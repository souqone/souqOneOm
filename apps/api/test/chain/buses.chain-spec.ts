import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { closeTestApp, createTestApp, getPrisma } from '../setup';
import { ENTITY_TYPES } from '../../src/common/constants/entity-types.constants';
import {
  CONTRACT_HEADERS,
  assertFavoriteCycle,
  assertVersionGate,
  createChainUser,
  ensureLocationSeed,
  projectToHomeFeed,
  syncRealMeiliAndWait,
} from './chain-helpers';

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
    const { governorateId, wilayaId } = await ensureLocationSeed(prisma);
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
        busListingType: 'BUS_SALE',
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

    // Create with contract values
    const created = await request(app.getHttpServer())
      .post('/api/buses')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({
        title: `${uniqueToken} Sale`,
        description: 'Clean 30-seat bus ready for operation',
        busListingType: 'BUS_SALE',
        busType: 'COASTER',
        make: 'Toyota',
        model: 'Coaster',
        year: 2022,
        capacity: 30,
        price: 18000,
        governorateId,
        wilayaId,
      })
      .expect(201);

    const id: string = created.body.id;
    expect(id).toBeTruthy();

    // List filter
    const listed = await request(app.getHttpServer())
      .get('/api/buses?busType=COASTER&busListingType=BUS_SALE')
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(listed.body.items.some((x: { id: string }) => x.id === id)).toBe(true);

    // Real Meilisearch search
    await syncRealMeiliAndWait(app);
    const searched = await request(app.getHttpServer())
      .get(`/api/search?q=${uniqueToken}&entityType=buses`)
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(searched.body.items.some((h: { id: string }) => h.id === id)).toBe(true);

    // Home feed
    await projectToHomeFeed(app, ENTITY_TYPES.BUS_LISTING, id);
    const feed = await request(app.getHttpServer())
      .get('/api/home/feed')
      .expect(200);
    expect(feed.body.items.some((i: { entityId?: string; id?: string }) => i.entityId === id || i.id === id)).toBe(true);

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
      .send({ busType: 'LARGE_BUS' })
      .expect(200);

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
  });
});
