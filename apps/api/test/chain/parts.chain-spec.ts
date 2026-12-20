import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  closeTestApp,
  createTestApp,
  getPrisma,
  getTestBrandAndModel,
} from '../setup';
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
import { testImageUrl } from '../helpers/test-images';

describe('Chain Test — Parts (Real Meilisearch + Contract Gate)', () => {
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
    await getTestBrandAndModel();
    const seller = await createChainUser(prisma);
    const uniqueToken = 'ChainPartBrake55';

    await assertVersionGate(app, '/api/parts');

    // Invalid partCategory -> 400
    await request(app.getHttpServer())
      .post('/api/parts')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({
        title: `${uniqueToken} Bad`,
        description: 'Invalid category',
        partCategory: 'INVALID_CAT',
        condition: 'NEW',
        price: 45,
        compatibleMakes: ['Toyota'],
        governorateId,
        wilayaId,
      })
      .expect(400);

    // Create with contract values
    const created = await request(app.getHttpServer())
      .post('/api/parts')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({
        title: `${uniqueToken} Genuine`,
        description: 'Original brake pads for Toyota',
        partCategory: 'BRAKES',
        dealType: 'SALE',
        condition: 'NEW',
        isOriginal: true,
        price: 45,
        compatibleMakes: ['Toyota'],
        images: [testImageUrl('part')],
        governorateId,
        wilayaId,
      })
      .expect(201);

    const id: string = created.body.id;
    expect(id).toBeTruthy();

    // List filter
    const listed = await request(app.getHttpServer())
      .get('/api/parts?partCategory=BRAKES&dealType=SALE&condition=NEW&make=Toyota')
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(listed.body.items.some((x: { id: string }) => x.id === id)).toBe(true);

    // Real outbox -> Bull -> Meilisearch + Home feed sync
    await relayOutboxAndWaitForSync(app, prisma, ENTITY_TYPES.SPARE_PART, id);
    const searched = await request(app.getHttpServer())
      .get(`/api/search?q=${uniqueToken}&entityType=parts&dealType=SALE&make=Toyota`)
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(searched.body.items.some((h: { id: string }) => h.id === id)).toBe(true);

    // Home feed (populated by real Bull feed-projection worker)
    await assertInHomeFeed(app, id);

    // Detail
    const detail = await request(app.getHttpServer())
      .get(`/api/parts/${id}`)
      .expect(200);
    expect(detail.body.partCategory).toBe('BRAKES');

    // Edit
    await request(app.getHttpServer())
      .patch(`/api/parts/${id}`)
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({ partCategory: 'ENGINE', dealType: 'WANTED', condition: 'USED' })
      .expect(200);

    // Real outbox -> Bull -> Meilisearch sync after edit
    await relayOutboxAndWaitForSync(app, prisma, ENTITY_TYPES.SPARE_PART, id);
    const searchedAfter = await request(app.getHttpServer())
      .get(`/api/search?q=${uniqueToken}&entityType=parts&dealType=WANTED&make=Toyota`)
      .set(CONTRACT_HEADERS)
      .expect(200);
    const editedHit = searchedAfter.body.items.find((h: { id: string }) => h.id === id);
    expect(editedHit).toBeDefined();
    expect(editedHit.partCategory).toBe('ENGINE');
    expect(editedHit.dealType).toBe('WANTED');
    expect(editedHit.condition).toBe('USED');

    // Filter again
    const listedAfter = await request(app.getHttpServer())
      .get('/api/parts?partCategory=ENGINE&condition=USED')
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(listedAfter.body.items.some((x: { id: string }) => x.id === id)).toBe(true);

    // My listings & favorites
    const myRes = await request(app.getHttpServer())
      .get('/api/parts/my')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .expect(200);
    const myItems: Array<{ id: string }> = Array.isArray(myRes.body)
      ? myRes.body
      : myRes.body.items ?? [];
    expect(myItems.some((x) => x.id === id)).toBe(true);

    await assertFavoriteCycle(app, seller.accessToken, ENTITY_TYPES.SPARE_PART, id);
  });
});
