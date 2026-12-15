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

    // Real Meilisearch search
    await syncRealMeiliAndWait(app);
    const searched = await request(app.getHttpServer())
      .get(`/api/search?q=${uniqueToken}&entityType=operators`)
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(searched.body.items.some((h: { id: string }) => h.id === id)).toBe(true);

    // Home feed
    await projectToHomeFeed(app, ENTITY_TYPES.OPERATOR_LISTING, id);
    const feed = await request(app.getHttpServer())
      .get('/api/home/feed')
      .expect(200);
    expect(feed.body.items.some((i: { entityId?: string; id?: string }) => i.entityId === id || i.id === id)).toBe(true);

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
      .send({ operatorType: 'DRIVER' })
      .expect(200);

    // Filter again
    const listedAfter = await request(app.getHttpServer())
      .get('/api/operators?operatorType=DRIVER')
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
