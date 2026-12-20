import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  closeTestApp,
  createTestApp,
  getPrisma,
  getValidListingPayload,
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

describe('Chain Test — Cars (Real Meilisearch + Contract Gate)', () => {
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
    const uniqueToken = 'ChainCarAlpha99';

    await assertVersionGate(app, '/api/listings');

    // Old / removed value -> 400
    const badPayload = await getValidListingPayload({
      title: `${uniqueToken} Bad`,
      bodyType: 'CONVERTIBLE',
      governorateId,
      wilayaId,
    });
    await request(app.getHttpServer())
      .post('/api/listings')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send(badPayload)
      .expect(400);

    // Create with contract values
    const createPayload = await getValidListingPayload({
      title: `${uniqueToken} Sedan`,
      bodyType: 'SEDAN',
      driveType: 'FWD',
      dealType: 'RENTAL',
      condition: 'USED',
      fuelType: 'PETROL',
      transmission: 'AUTOMATIC',
      exteriorColor: 'أبيض',
      mileage: 25000,
      dailyPrice: 20,
      cancellationPolicy: 'FLEXIBLE',
      images: [testImageUrl('car')],
      governorateId,
      wilayaId,
    });
    const created = await request(app.getHttpServer())
      .post('/api/listings')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send(createPayload)
      .expect(201);

    const id: string = created.body.id;
    const version: number = created.body.version ?? 1;
    expect(id).toBeTruthy();

    // List filter
    const listed = await request(app.getHttpServer())
      .get('/api/listings?bodyType=SEDAN&driveType=FWD&fuelType=PETROL&dealType=RENTAL')
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(listed.body.items.some((x: { id: string }) => x.id === id)).toBe(true);

    // Real outbox -> Bull -> Meilisearch + Home feed sync
    await relayOutboxAndWaitForSync(app, prisma, ENTITY_TYPES.LISTING, id);
    const searched = await request(app.getHttpServer())
      .get(`/api/search?q=${uniqueToken}&entityType=listings&dealType=RENTAL`)
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(searched.body.items.some((h: { id: string }) => h.id === id)).toBe(true);

    // Home feed (populated by real Bull feed-projection worker)
    await assertInHomeFeed(app, id);

    // Detail
    const detail = await request(app.getHttpServer())
      .get(`/api/listings/${id}`)
      .expect(200);
    expect(detail.body.bodyType).toBe('SEDAN');

    // Edit with new contract value
    const editedTitle = `${uniqueToken} EditedSUV`;
    await request(app.getHttpServer())
      .patch(`/api/listings/${id}`)
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({ bodyType: 'SUV', title: editedTitle, version })
      .expect(200);

    // Real outbox -> Bull -> Meilisearch sync after edit
    await relayOutboxAndWaitForSync(app, prisma, ENTITY_TYPES.LISTING, id);
    const searchedAfter = await request(app.getHttpServer())
      .get(`/api/search?q=${uniqueToken}&entityType=listings`)
      .set(CONTRACT_HEADERS)
      .expect(200);
    const editedHit = searchedAfter.body.items.find((h: { id: string }) => h.id === id);
    expect(editedHit).toBeDefined();
    expect(editedHit.title).toBe(editedTitle);

    // Filter again
    const listedAfter = await request(app.getHttpServer())
      .get('/api/listings?bodyType=SUV')
      .set(CONTRACT_HEADERS)
      .expect(200);
    expect(listedAfter.body.items.some((x: { id: string }) => x.id === id)).toBe(true);

    // My listings & favorites
    const myRes = await request(app.getHttpServer())
      .get('/api/listings/my')
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .expect(200);
    expect(myRes.body.items.some((x: { id: string }) => x.id === id)).toBe(true);

    await assertFavoriteCycle(app, seller.accessToken, ENTITY_TYPES.LISTING, id);
  });
});
