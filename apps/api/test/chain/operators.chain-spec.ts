import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { closeTestApp, createTestApp, getPrisma } from '../setup';
import { ENTITY_TYPES } from '../../src/common/constants/entity-types.constants';
import { CLIENT_CONTRACT_HEADER } from '../../src/common/config/client-contract.config';
import { CANDIDATE_CACHE_PREFIX } from '../../src/home-feed/api/feed-candidates.repository';
import type { HomeFeedResponse } from '../../src/home-feed/api/home-feed.contract';
import { RedisService } from '../../src/redis/redis.service';
import {
  CONTRACT_HEADERS,
  assertFavoriteCycle,
  assertInHomeFeed,
  assertVersionGate,
  createChainUser,
  getSeededLocation,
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
    const { governorateId, wilayaId } = await getSeededLocation(prisma);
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

  it('availability: search filters and sorts by it, and an unavailable operator leaves the home feed', async () => {
    const prisma = getPrisma();
    const { governorateId, wilayaId } = await getSeededLocation(prisma);
    const token = 'ChainAvailability81';

    const createSyncedOperator = async (title: string) => {
      const owner = await createChainUser(prisma);
      const created = await request(app.getHttpServer())
        .post('/api/operators')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .set(CONTRACT_HEADERS)
        .send({
          title: `${token} ${title}`,
          description: 'Excavator operator used to check availability end to end',
          operatorType: 'OPERATOR',
          experienceYears: 3,
          equipmentTypes: ['EXCAVATOR'],
          certifications: ['HEAVY_LICENSE'],
          dailyRate: 30,
          governorateId,
          wilayaId,
        })
        .expect(201);
      const id: string = created.body.id;
      await relayOutboxAndWaitForSync(app, prisma, ENTITY_TYPES.OPERATOR_LISTING, id);
      return { id, accessToken: owner.accessToken };
    };

    const searchHits = async (query: string) => {
      const res = await request(app.getHttpServer())
        .get(`/api/search?q=${token}&entityType=operators${query}`)
        .set(CONTRACT_HEADERS)
        .expect(200);
      const items: { id: string; isAvailableForWork: boolean; isOnline: boolean; [field: string]: unknown }[] = res.body.items;
      return items;
    };

    const available = await createSyncedOperator('working');
    // Newer than the first one, so only the availability sort can put it second.
    const unavailable = await createSyncedOperator('away');
    await request(app.getHttpServer())
      .patch(`/api/operators/${unavailable.id}/availability`)
      .set('Authorization', `Bearer ${unavailable.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({ isAvailableForWork: false })
      .expect(200);
    await relayOutboxAndWaitForSync(app, prisma, ENTITY_TYPES.OPERATOR_LISTING, unavailable.id);

    const all = await searchHits('');
    expect(all.map((hit) => [hit.id, hit.isAvailableForWork, hit.isOnline])).toEqual([
      [available.id, true, false],
      [unavailable.id, false, false],
    ]);
    expect(all[0]).toMatchObject({
      equipmentTypes: ['EXCAVATOR'],
      certifications: ['HEAVY_LICENSE'],
      whatsappEnabled: false,
      averageRating: null,
      reviewCount: 0,
    });
    const now = await searchHits('&availableNow=true');
    expect(now.map((hit) => hit.id)).toEqual([available.id]);

    await app.get(RedisService).delPattern(`${CANDIDATE_CACHE_PREFIX}:*`);
    await assertInHomeFeed(app, available.id);
    const feed = await request(app.getHttpServer()).get('/api/home/feed').expect(200);
    expect(JSON.stringify(feed.body)).not.toContain(unavailable.id);

    const home = await request(app.getHttpServer())
      .get('/api/home/feed')
      .set(CLIENT_CONTRACT_HEADER, '4')
      .expect(200);
    const { modules, items }: HomeFeedResponse = home.body;
    const shown = modules?.operators.find((operator) => operator.id === available.id);
    expect(shown?.card).toMatchObject({ isOnline: false, averageRating: null, reviewCount: 0 });
    expect(items.map((item) => item.id)).not.toContain(available.id);
    expect(JSON.stringify(home.body)).not.toContain(unavailable.id);
  });
});
