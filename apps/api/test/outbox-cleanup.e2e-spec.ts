import { INestApplication } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { closeTestApp, createTestApp, getPrisma } from './setup';
import { OutboxCleanupService } from '../src/search/outbox-cleanup.service';

const NOW = new Date('2030-01-31T00:00:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

describe('outbox cleanup (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(() => getPrisma().outboxEvent.deleteMany());

  afterAll(async () => {
    await getPrisma().outboxEvent.deleteMany();
    await closeTestApp();
  });

  const event = (id: string, state: Partial<Prisma.OutboxEventCreateManyInput>) =>
    ({ id, entityType: 'LISTING', entityId: 'car-1', action: 'UPSERT', ...state });

  it('deletes only the events processed more than a week ago', async () => {
    await getPrisma().outboxEvent.createMany({
      data: [
        event('processed-8-days-ago', { status: 'COMPLETED', processedAt: daysAgo(8), createdAt: daysAgo(8) }),
        event('processed-6-days-ago', { status: 'COMPLETED', processedAt: daysAgo(6), createdAt: daysAgo(6) }),
        event('waited-long-processed-today', { status: 'COMPLETED', processedAt: NOW, createdAt: daysAgo(30) }),
        event('still-waiting', { status: 'PENDING', createdAt: daysAgo(30) }),
      ],
    });

    await expect(app.get(OutboxCleanupService).deleteProcessed(NOW)).resolves.toBe(1);

    const left = await getPrisma().outboxEvent.findMany({ select: { id: true }, orderBy: { id: 'asc' } });
    expect(left.map(({ id }) => id)).toEqual(['processed-6-days-ago', 'still-waiting', 'waited-long-processed-today']);
  });

  it('goes on until a table larger than one batch is clean', async () => {
    await getPrisma().outboxEvent.createMany({
      data: Array.from({ length: 5001 }, (_, i) => event(`old-${i}`, { status: 'COMPLETED', processedAt: daysAgo(90) })),
    });

    await expect(app.get(OutboxCleanupService).deleteProcessed(NOW)).resolves.toBe(5001);
  });
});
