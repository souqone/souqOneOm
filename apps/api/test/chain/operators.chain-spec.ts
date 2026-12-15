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
  ensureLocationSeed,
  relayOutboxAndWaitForSync,
} from './chain-helpers';

describe('Chain Test — Operators (Real Meilisearch + Contract Gate)', () => {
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
    const uniqueToken = 'ChainOperatorPro44';

    await assertVersionGate(app, '/api/operators');

    // Invalid operatorType -> 400
    await request(app.getHttpServer())
      .post('/api/operators')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({
        title: `${uniqueToken} Bad`,
        description: 'Invalid operator type payload for test',
        operatorType: 'INVALID_ROLE',
        experienceYears: 5,
        equipmentTypes: ['EXCAVATOR'],
        certifications: ['HEAVY_LICENSE'],
        dailyRate: 35,
        governorateId,
        wilayaId,
      })
      .expect(400);

    // Create with contract values
    const created = await request(app.getHttpServer())
      .post('/api/operators')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({
        title: `${uniqueToken} Heavy`,
        description: 'Experienced excavator operator available in Muscat',
        operatorType: 'OPERATOR',
        experienceYears: 5,
        equipmentTypes: ['EXCAVATOR'],
        certifications: ['HEAVY_LICENSE'],
        dailyRate: 35,
        governorateId,
        wilayaId,
      })
      .expect(201);

    const id: string = created.body.id;
    expect(id).toBeTruthy();

    // List filter
    const listed = await request(app.getHttpServer())
      .get('/api/operators?operatorType=OPERATOR&equipmentType=EXCAVATOR')
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(listed.body.items.some((x: { id: string }) => x.id === id)).toBe(true);

    // Real outbox -> Bull -> Meilisearch + Home feed sync
    await relayOutboxAndWaitForSync(app, prisma, ENTITY_TYPES.OPERATOR_LISTING, id);
    const searched = await request(app.getHttpServer())
      .get(`/api/search?q=${uniqueToken}&entityType=operators`)
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(searched.body.items.some((h: { id: string }) => h.id === id)).toBe(true);

    // Home feed (populated by real Bull feed-projection worker)
    await assertInHomeFeed(app, id);

    // Detail
    const detail = await request(app.getHttpServer())
      .get(`/api/operators/${id}`)
      .expect(200);
    expect(detail.body.operatorType).toBe('OPERATOR');

    // Edit
    await request(app.getHttpServer())
      .patch(`/api/operators/${id}`)
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({ equipmentTypes: ['LOADER'], experienceYears: 8 })
      .expect(200);

    // Real outbox -> Bull -> Meilisearch sync after edit
    await relayOutboxAndWaitForSync(app, prisma, ENTITY_TYPES.OPERATOR_LISTING, id);
    const searchedAfter = await request(app.getHttpServer())
      .get(`/api/search?q=${uniqueToken}&entityType=operators`)
      .set(CONTRACT_HEADERS)
      .expect(200);
    const editedHit = searchedAfter.body.items.find((h: { id: string }) => h.id === id);
    expect(editedHit).toBeDefined();
    expect(editedHit.experienceYears).toBe(8);

    // Filter again
    const listedAfter = await request(app.getHttpServer())
      .get('/api/operators?operatorType=OPERATOR&equipmentType=LOADER')
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(listedAfter.body.items.some((x: { id: string }) => x.id === id)).toBe(true);

    // My listings & favorites
    const myRes = await request(app.getHttpServer())
      .get('/api/operators/my')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .expect(200);
    const myItems: Array<{ id: string }> = Array.isArray(myRes.body)
      ? myRes.body
      : myRes.body.items ?? [];
    expect(myItems.some((x) => x.id === id)).toBe(true);

    await assertFavoriteCycle(app, seller.accessToken, ENTITY_TYPES.OPERATOR_LISTING, id);
  });
});
