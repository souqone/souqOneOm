import { INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bull';
import type { Job, Queue } from 'bull';
import request from 'supertest';
import type { MeiliSearch } from 'meilisearch';
import { PrismaService } from '../../src/prisma/prisma.service';
import { MEILI_CLIENT } from '../../src/search/meili.provider';
import { OutboxRelayService } from '../../src/search/outbox-relay.service';
import { FEED_PROJECTION_QUEUE } from '../../src/home-feed/home-feed.constants';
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

function waitForBullJob(
  queue: Queue,
  queueLabel: string,
  entityId: string,
  timeoutMs = 20000,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for Bull "${queueLabel}" job for entity ${entityId}`));
    }, timeoutMs);

    const onCompleted = (job: Job<{ entityId?: string }>) => {
      if (job?.data?.entityId === entityId) {
        cleanup();
        resolve();
      }
    };

    const onFailed = (job: Job<{ entityId?: string }>, err: Error) => {
      if (job?.data?.entityId === entityId) {
        cleanup();
        reject(
          new Error(
            `Bull "${queueLabel}" job ${job.id} failed for entity ${entityId}: ${err?.message ?? String(err)}`,
          ),
        );
      }
    };

    const cleanup = () => {
      clearTimeout(timer);
      queue.off('completed', onCompleted);
      queue.off('failed', onFailed);
    };

    queue.on('completed', onCompleted);
    queue.on('failed', onFailed);
  });
}

async function waitForMeiliTasks(meili: MeiliSearch, timeoutMs = 20000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const tasks = await meili.tasks.getTasks({
      statuses: ['enqueued', 'processing'],
      limit: 5,
    });
    if (tasks.results.length === 0) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('Timed out waiting for Meilisearch tasks to finish');
}

/**
 * Runs the real outbox -> Bull -> worker sync path for an entity:
 * 1. Asserts a PENDING outbox_events row exists for (entityType, entityId).
 * 2. Calls OutboxRelayService.processOutboxEvents() (the real relay).
 * 3. Waits for both 'search-sync' and 'feed-projection' Bull jobs to complete
 *    (fails immediately if either job fails).
 * 4. Waits for Meilisearch indexing tasks to drain.
 */
export async function relayOutboxAndWaitForSync(
  app: INestApplication,
  prisma: PrismaService,
  entityType: EntityType,
  entityId: string,
): Promise<void> {
  const meili = app.get<MeiliSearch | null>(MEILI_CLIENT);
  if (!meili) {
    throw new Error('MEILI_CLIENT is null — chain tests require a real Meilisearch service');
  }

  const pendingEvent = await prisma.outboxEvent.findFirst({
    where: { entityType, entityId, status: 'PENDING' },
    orderBy: { createdAt: 'desc' },
  });
  expect(pendingEvent).not.toBeNull();

  const searchSyncQueue = app.get<Queue>(getQueueToken('search-sync'));
  const feedProjectionQueue = app.get<Queue>(getQueueToken(FEED_PROJECTION_QUEUE));
  const outboxRelay = app.get(OutboxRelayService);

  const searchJobDone = waitForBullJob(searchSyncQueue, 'search-sync', entityId);
  const feedJobDone = waitForBullJob(feedProjectionQueue, FEED_PROJECTION_QUEUE, entityId);

  await outboxRelay.processOutboxEvents();
  await Promise.all([searchJobDone, feedJobDone]);

  const relayedEvent = await prisma.outboxEvent.findUnique({
    where: { id: pendingEvent!.id },
  });
  expect(relayedEvent?.status).toBe('PROCESSED');

  const [failedSearchJobs, failedFeedJobs] = await Promise.all([
    searchSyncQueue.getFailed(),
    feedProjectionQueue.getFailed(),
  ]);
  const entityFailedSearch = failedSearchJobs.filter((j) => j?.data?.entityId === entityId);
  const entityFailedFeed = failedFeedJobs.filter((j) => j?.data?.entityId === entityId);
  expect(entityFailedSearch).toHaveLength(0);
  expect(entityFailedFeed).toHaveLength(0);

  await waitForMeiliTasks(meili);
}

interface HomeFeedRow {
  kind: 'item' | 'strip';
  item?: { id: string };
  strip?: { items: Array<{ id: string }> };
}

export async function assertInHomeFeed(
  app: INestApplication,
  entityId: string,
): Promise<void> {
  const feed = await request(app.getHttpServer())
    .get('/api/home/feed')
    .expect(200);

  expect(Array.isArray(feed.body.rows)).toBe(true);
  const rows: HomeFeedRow[] = feed.body.rows;
  const found = rows.some(
    (r) =>
      r.item?.id === entityId ||
      (r.kind === 'strip' && Array.isArray(r.strip?.items) && r.strip.items.some((i) => i.id === entityId)),
  );
  expect(found).toBe(true);
}

interface FavoriteListItem {
  id: string;
  entityType: string;
  entityId: string;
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

  expect(Array.isArray(favs.body.items)).toBe(true);
  const items: FavoriteListItem[] = favs.body.items;
  expect(items.some((i) => i.entityId === entityId && i.entityType === entityType)).toBe(true);
}
