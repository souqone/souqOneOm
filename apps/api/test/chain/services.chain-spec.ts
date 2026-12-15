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

describe('Chain Test — Services (Real Meilisearch + Contract Gate)', () => {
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
    const uniqueToken = 'ChainServiceMaint33';

    await assertVersionGate(app, '/api/services');

    // Old Arabic specialization -> 400
    await request(app.getHttpServer())
      .post('/api/services')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({
        title: `${uniqueToken} Bad`,
        description: 'Legacy Arabic specialization should be rejected',
        serviceType: 'MAINTENANCE',
        providerType: 'WORKSHOP',
        providerName: 'Al Noor Garage',
        specializations: ['تغيير زيت وفلاتر'],
        priceFrom: 15,
        images: ['/uploads/test-service.jpg'],
        governorateId,
        wilayaId,
      })
      .expect(400);

    // Create with contract English specialization key
    const created = await request(app.getHttpServer())
      .post('/api/services')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({
        title: `${uniqueToken} Workshop`,
        description: 'Full periodic maintenance and oil change',
        serviceType: 'MAINTENANCE',
        providerType: 'WORKSHOP',
        providerName: 'Al Noor Garage',
        specializations: ['OIL_AND_FILTERS', 'AC_REPAIR'],
        priceFrom: 15,
        images: ['/uploads/test-service.jpg'],
        governorateId,
        wilayaId,
      })
      .expect(201);

    const id: string = created.body.id;
    expect(id).toBeTruthy();

    // List filter
    const listed = await request(app.getHttpServer())
      .get('/api/services?serviceType=MAINTENANCE&specializations=OIL_AND_FILTERS')
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(listed.body.items.some((x: { id: string }) => x.id === id)).toBe(true);

    // Real outbox -> Bull -> Meilisearch + Home feed sync
    await relayOutboxAndWaitForSync(app, prisma, ENTITY_TYPES.CAR_SERVICE, id);
    const searched = await request(app.getHttpServer())
      .get(`/api/search?q=${uniqueToken}&entityType=services`)
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(searched.body.items.some((h: { id: string }) => h.id === id)).toBe(true);

    // Home feed (populated by real Bull feed-projection worker)
    await assertInHomeFeed(app, id);

    // Detail
    const detail = await request(app.getHttpServer())
      .get(`/api/services/${id}`)
      .expect(200);
    expect(detail.body.specializations).toEqual(['OIL_AND_FILTERS', 'AC_REPAIR']);

    // Edit with new contract key
    const updatedProviderName = 'Al Noor Updated';
    await request(app.getHttpServer())
      .patch(`/api/services/${id}`)
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({ specializations: ['AUTO_ELECTRICAL'], providerName: updatedProviderName })
      .expect(200);

    // Real outbox -> Bull -> Meilisearch sync after edit
    await relayOutboxAndWaitForSync(app, prisma, ENTITY_TYPES.CAR_SERVICE, id);
    const searchedAfter = await request(app.getHttpServer())
      .get(`/api/search?q=${uniqueToken}&entityType=services`)
      .set(CONTRACT_HEADERS)
      .expect(200);
    const editedHit = searchedAfter.body.items.find((h: { id: string }) => h.id === id);
    expect(editedHit).toBeDefined();
    expect(editedHit.providerName).toBe(updatedProviderName);

    // Filter again
    const listedAfter = await request(app.getHttpServer())
      .get('/api/services?serviceType=MAINTENANCE&specializations=AUTO_ELECTRICAL')
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(listedAfter.body.items.some((x: { id: string }) => x.id === id)).toBe(true);

    // My listings & favorites
    const myRes = await request(app.getHttpServer())
      .get('/api/services/my')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .expect(200);
    expect(myRes.body.items.some((x: { id: string }) => x.id === id)).toBe(true);

    await assertFavoriteCycle(app, seller.accessToken, ENTITY_TYPES.CAR_SERVICE, id);
  });
});
