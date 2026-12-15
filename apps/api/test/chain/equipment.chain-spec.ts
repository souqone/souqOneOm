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

describe('Chain Test — Equipment (Real Meilisearch + Contract Gate)', () => {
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
    const uniqueToken = 'ChainEquipCat88';

    await assertVersionGate(app, '/api/equipment');

    // Invalid equipmentType -> 400
    await request(app.getHttpServer())
      .post('/api/equipment')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({
        title: `${uniqueToken} Bad`,
        description: 'Invalid equipment type payload for test',
        equipmentType: 'INVALID_EQUIP',
        listingType: 'EQUIPMENT_SALE',
        make: 'Caterpillar',
        model: '320D',
        year: 2022,
        condition: 'USED',
        price: 25000,
        governorateId,
        wilayaId,
      })
      .expect(400);

    // Create with contract values
    const created = await request(app.getHttpServer())
      .post('/api/equipment')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({
        title: `${uniqueToken} Excavator`,
        description: 'Heavy duty excavator in clean working state',
        equipmentType: 'EXCAVATOR',
        listingType: 'EQUIPMENT_SALE',
        make: 'Caterpillar',
        model: '320D',
        year: 2022,
        condition: 'USED',
        price: 25000,
        governorateId,
        wilayaId,
      })
      .expect(201);

    const id: string = created.body.id;
    expect(id).toBeTruthy();

    // List filter
    const listed = await request(app.getHttpServer())
      .get('/api/equipment?equipmentType=EXCAVATOR&make=Caterpillar&conditions=USED,LIKE_NEW')
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(listed.body.items.some((x: { id: string }) => x.id === id)).toBe(true);

    // Real Meilisearch search
    await syncRealMeiliAndWait(app);
    const searched = await request(app.getHttpServer())
      .get(`/api/search?q=${uniqueToken}&entityType=equipment&make=Caterpillar`)
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(searched.body.items.some((h: { id: string }) => h.id === id)).toBe(true);

    // Home feed
    await projectToHomeFeed(app, ENTITY_TYPES.EQUIPMENT_LISTING, id);
    const feed = await request(app.getHttpServer())
      .get('/api/home/feed')
      .expect(200);
    expect(feed.body.items.some((i: { entityId?: string; id?: string }) => i.entityId === id || i.id === id)).toBe(true);

    // Detail
    const detail = await request(app.getHttpServer())
      .get(`/api/equipment/${id}`)
      .expect(200);
    expect(detail.body.make).toBe('Caterpillar');

    // Edit
    await request(app.getHttpServer())
      .patch(`/api/equipment/${id}`)
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({ make: 'Komatsu', equipmentType: 'LOADER' })
      .expect(200);

    // Filter again
    const listedAfter = await request(app.getHttpServer())
      .get('/api/equipment?equipmentType=LOADER&make=Komatsu')
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(listedAfter.body.items.some((x: { id: string }) => x.id === id)).toBe(true);

    // My listings & favorites
    const myRes = await request(app.getHttpServer())
      .get('/api/equipment/my')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .expect(200);
    expect(myRes.body.items.some((x: { id: string }) => x.id === id)).toBe(true);

    await assertFavoriteCycle(app, seller.accessToken, ENTITY_TYPES.EQUIPMENT_LISTING, id);
  });
});
