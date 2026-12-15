import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { MeiliSearch } from 'meilisearch';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SearchService } from '../../src/search/search.service';
import { MEILI_CLIENT } from '../../src/search/meili.provider';
import { FeedProjectionService } from '../../src/home-feed/feed-projection.service';
import type { FeedEntityType } from '../../src/home-feed/home-feed.constants';
import {
  CLIENT_CONTRACT_UPGRADE_MESSAGE,
  DEFAULT_MIN_CLIENT_CONTRACT,
} from '../../src/common/config/client-contract.config';
import { registerUser } from '../setup';
import type { EntityType } from '../../src/common/constants/entity-types.constants';

export const CONTRACT_HEADERS = {
  'x-client-contract': String(DEFAULT_MIN_CLIENT_CONTRACT),
};

export async function ensureLocationSeed(prisma: PrismaService): Promise<{
  governorateId: number;
  wilayaId: number;
}> {
  let gov = await prisma.governorate.findFirst({ where: { nameEn: 'Muscat' } });
  if (!gov) {
    gov = await prisma.governorate.create({
      data: {
        nameAr: 'مسقط',
        nameEn: 'Muscat',
      },
    });
  }

  let wilaya = await prisma.wilaya.findFirst({
    where: { nameEn: 'Seeb', governorateId: gov.id },
  });
  if (!wilaya) {
    wilaya = await prisma.wilaya.create({
      data: {
        nameAr: 'السيب',
        nameEn: 'Seeb',
        governorateId: gov.id,
      },
    });
  }

  return { governorateId: gov.id, wilayaId: wilaya.id };
}

export async function createChainUser(prisma: PrismaService) {
  const auth = await registerUser();
  await prisma.user.update({
    where: { id: auth.user.id },
    data: {
      isVerified: true,
      emailVerifiedAt: new Date(),
      termsVersion: '2026-04-01',
    },
  });
  return auth;
}

export async function assertVersionGate(
  app: INestApplication,
  browsePath: string,
): Promise<void> {
  const cfg = await request(app.getHttpServer())
    .get('/api/app/config')
    .expect(200);
  expect(cfg.body).toEqual({ minClientContract: DEFAULT_MIN_CLIENT_CONTRACT });

  const missingHeader = await request(app.getHttpServer())
    .get(browsePath)
    .expect(426);
  expect(missingHeader.body).toMatchObject({
    statusCode: 426,
    code: 'CLIENT_UPGRADE_REQUIRED',
    message: CLIENT_CONTRACT_UPGRADE_MESSAGE,
    minClientContract: DEFAULT_MIN_CLIENT_CONTRACT,
  });

  const oldHeader = await request(app.getHttpServer())
    .get(browsePath)
    .set('x-client-contract', '1')
    .expect(426);
  expect(oldHeader.body).toMatchObject({
    statusCode: 426,
    message: CLIENT_CONTRACT_UPGRADE_MESSAGE,
  });
}

export async function syncRealMeiliAndWait(app: INestApplication): Promise<void> {
  const meili = app.get<MeiliSearch | null>(MEILI_CLIENT);
  if (!meili) {
    throw new Error('MEILI_CLIENT is null — chain tests require a real Meilisearch service');
  }
  const searchService = app.get(SearchService);
  await searchService.reindexAll();

  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const tasks = await meili.tasks.getTasks({
      statuses: ['enqueued', 'processing'],
      limit: 5,
    });
    if (tasks.results.length === 0) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Timed out waiting for Meilisearch tasks to finish');
}

export async function projectToHomeFeed(
  app: INestApplication,
  entityType: EntityType,
  entityId: string,
): Promise<void> {
  const projection = app.get(FeedProjectionService);
  await projection.project(entityType as FeedEntityType, entityId);
}

export async function assertInHomeFeed(
  app: INestApplication,
  entityType: EntityType,
  entityId: string,
): Promise<void> {
  await projectToHomeFeed(app, entityType, entityId);
  const feed = await request(app.getHttpServer())
    .get('/api/home/feed')
    .expect(200);
  const rows: Array<{
    kind?: string;
    item?: { id?: string };
    strip?: { items?: Array<{ id?: string }> };
    id?: string;
    entityId?: string;
  }> = Array.isArray(feed.body?.rows)
    ? feed.body.rows
    : Array.isArray(feed.body?.items)
      ? feed.body.items
      : [];
  const found = rows.some(
    (r) =>
      r.id === entityId ||
      r.entityId === entityId ||
      r.item?.id === entityId ||
      (Array.isArray(r.strip?.items) && r.strip.items.some((i) => i.id === entityId)),
  );
  expect(found).toBe(true);
}

export async function assertFavoriteCycle(
  app: INestApplication,
  accessToken: string,
  entityType: EntityType,
  entityId: string,
): Promise<void> {
  await request(app.getHttpServer())
    .post(`/api/favorites/${entityType}/${entityId}`)
    .set('Authorization', `Bearer ${accessToken}`)
    .expect(201);

  const favs = await request(app.getHttpServer())
    .get('/api/favorites')
    .set('Authorization', `Bearer ${accessToken}`)
    .expect(200);

  const items: Array<{ id?: string; entityId?: string }> = Array.isArray(favs.body)
    ? favs.body
    : Array.isArray(favs.body?.items)
      ? favs.body.items
      : [];

  expect(items.some((i) => i.id === entityId || i.entityId === entityId)).toBe(true);
}
