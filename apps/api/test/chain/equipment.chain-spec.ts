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
    const { governorateId, wilayaId } = await getSeededLocation(prisma);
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
        dealType: 'SALE',
        make: 'Caterpillar',
        model: '320D',
        year: 2022,
        condition: 'USED',
        price: 25000,
        images: [freshImageUrl('eq')],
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
        dealType: 'SALE',
        make: 'Caterpillar',
        model: '320D',
        year: 2022,
        condition: 'USED',
        price: 25000,
        images: [freshImageUrl('eq')],
        governorateId,
        wilayaId,
      })
      .expect(201);

    const id: string = created.body.id;
    expect(id).toBeTruthy();

    // List filter
    const listed = await request(app.getHttpServer())
      .get('/api/equipment?equipmentType=EXCAVATOR&dealType=SALE&make=Caterpillar&conditions=USED,LIKE_NEW')
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(listed.body.items.some((x: { id: string }) => x.id === id)).toBe(true);

    // Real outbox -> Bull -> Meilisearch + Home feed sync
    await relayOutboxAndWaitForSync(app, prisma, ENTITY_TYPES.EQUIPMENT_LISTING, id);
    const searched = await request(app.getHttpServer())
      .get(`/api/search?q=${uniqueToken}&entityType=equipment&dealType=SALE&make=Caterpillar`)
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(searched.body.items.some((h: { id: string }) => h.id === id)).toBe(true);

    // Home feed (populated by real Bull feed-projection worker)
    await assertInHomeFeed(app, id);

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

    // Real outbox -> Bull -> Meilisearch sync after edit
    await relayOutboxAndWaitForSync(app, prisma, ENTITY_TYPES.EQUIPMENT_LISTING, id);
    const searchedAfter = await request(app.getHttpServer())
      .get(`/api/search?q=${uniqueToken}&entityType=equipment&make=Komatsu`)
      .set(CONTRACT_HEADERS)
      .expect(200);
    const editedHit = searchedAfter.body.items.find((h: { id: string }) => h.id === id);
    expect(editedHit).toBeDefined();
    expect(editedHit.make).toBe('Komatsu');
    expect(editedHit.equipmentType).toBe('LOADER');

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
