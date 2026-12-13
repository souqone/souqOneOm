import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../redis/redis.service';
import { FeedEventDto } from '../feed-events.dto';
import {
  actorUnits,
  eventDedupeId,
  FeedEventsService,
  isInTimeWindow,
} from '../feed-events.service';
import { FeedInterestsWriter, InterestDelta } from '../feed-interests.writer';
import { FEED_STATS_BUFFER_KEY, FeedStatsBuffer, statField } from '../feed-stats.buffer';
import { FakeRedisClient, fakeRedisService } from './fake-redis';

const NOW = new Date('2026-12-13T08:00:00.000Z');
const DAY = '2026-12-13';
const DEVICE = '3f1c2b9a-5d4e-4f6a-9b8c-7d6e5f4a3b2c';

interface Item {
  entityType: string;
  entityId: string;
  sellerId: string;
  isVisible: boolean;
  section?: string;
  subKey?: string | null;
  modelKey?: string | null;
  price?: number | null;
  governorateId?: number | null;
}

function setup(
  opts: {
    items?: Item[];
    user?: { createdAt: Date; phoneVerifiedAt: Date | null } | null;
    setting?: { enabled: boolean };
  } = {},
) {
  const items: Item[] = opts.items ?? [
    {
      entityType: 'LISTING',
      entityId: 'car-1',
      sellerId: 'seller-1',
      isVisible: true,
      section: 'cars',
      subKey: 'Toyota',
      modelKey: 'Camry',
      price: 5500,
      governorateId: 1,
    },
    {
      entityType: 'CAR_SERVICE',
      entityId: 'svc-1',
      sellerId: 'seller-2',
      isVisible: true,
      section: 'services',
    },
    { entityType: 'LISTING', entityId: 'car-hidden', sellerId: 'seller-1', isVisible: false },
  ];
  const findMany = jest.fn(
    async (args: { where: { OR: Array<{ entityType: string; entityId: string }> } }) =>
      items
        .filter((i) =>
          args.where.OR.some((o) => o.entityType === i.entityType && o.entityId === i.entityId),
        )
        .map((i) => ({
          section: 'cars',
          subKey: null,
          modelKey: null,
          price: null,
          governorateId: null,
          ...i,
        })),
  );
  const findUnique = jest.fn(async () =>
    opts.user === undefined
      ? { createdAt: new Date('2025-01-01'), phoneVerifiedAt: new Date('2025-01-02') }
      : opts.user,
  );
  const executeRaw = jest.fn();
  const createSearches = jest.fn();
  const prisma = {
    feedItem: { findMany },
    user: { findUnique },
    feedPersonalizationSetting: { findUnique: jest.fn(async () => opts.setting ?? null) },
    userSearchEvent: { createMany: createSearches },
    $executeRaw: executeRaw,
  } as unknown as PrismaService;
  const client = new FakeRedisClient();
  const redis = fakeRedisService(client) as unknown as RedisService;
  const stats = new FeedStatsBuffer(prisma, redis);
  const writer = new FeedInterestsWriter(prisma, redis);
  const apply = jest.spyOn(writer, 'apply');
  const service = new FeedEventsService(prisma, redis, stats, writer);
  const counts = () => client.hgetall(FEED_STATS_BUFFER_KEY);
  return { service, client, counts, findMany, findUnique, apply, executeRaw, createSearches };
}

function ev(partial: Partial<FeedEventDto>): FeedEventDto {
  return { type: 'impression', at: '2026-12-13T07:59:00.000Z', ...partial } as FeedEventDto;
}

const imp = (id: string, entityId = 'car-1', sessionId = 'hs_1', entityType = 'CAR') =>
  ev({ id, type: 'impression', entityType, entityId, source: 'home', sessionId, position: 0 });
const svc = (id: string) => imp(id, 'svc-1', 'hs_1', 'SERVICE');
const open = (id: string, entityId = 'car-1', entityType = 'CAR') =>
  ev({ id, type: 'open_detail', entityType, entityId, source: 'home' });
const field = (entityType: string, entityId: string, metric: 'impressions' | 'detailOpens') =>
  statField({ entityType: entityType as 'LISTING', entityId, day: DAY, metric });

describe('home events helpers', () => {
  it('keeps the time window of the contract', () => {
    expect(isInTimeWindow(new Date('2026-12-12T08:00:00.000Z'), NOW)).toBe(true);
    expect(isInTimeWindow(new Date('2026-12-12T07:59:59.000Z'), NOW)).toBe(false);
    expect(isInTimeWindow(new Date('2026-12-13T08:05:00.000Z'), NOW)).toBe(true);
    expect(isInTimeWindow(new Date('2026-12-13T08:05:01.000Z'), NOW)).toBe(false);
  });

  it('uses the app id for dedupe when there is one, else a stable hash', () => {
    expect(eventDedupeId(imp('evt_00000001'))).toBe('evt_00000001');
    const a = eventDedupeId(ev({ type: 'search', section: 'cars', query: 'x' }));
    expect(a).toBe(eventDedupeId(ev({ type: 'search', section: 'cars', query: 'x' })));
    expect(a).not.toBe(eventDedupeId(ev({ type: 'search', section: 'cars', query: 'y' })));
  });

  it('counts a new or unconfirmed account half (G2)', () => {
    expect(actorUnits(null, NOW)).toBe(2);
    expect(
      actorUnits(
        { createdAt: new Date('2025-01-01'), phoneVerifiedAt: new Date('2025-01-01') },
        NOW,
      ),
    ).toBe(2);
    expect(actorUnits({ createdAt: new Date('2025-01-01'), phoneVerifiedAt: null }, NOW)).toBe(1);
    expect(
      actorUnits({ createdAt: new Date('2026-12-13T00:00:00.000Z'), phoneVerifiedAt: NOW }, NOW),
    ).toBe(1);
  });
});

describe('FeedEventsService.ingest', () => {
  it('needs an account or a device id', async () => {
    const { service } = setup();
    await expect(
      service.ingest({ userId: null, deviceId: null, events: [imp('evt_00000001')], now: NOW }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts the contract example and counts the impression and the open', async () => {
    const { service, counts } = setup();
    const res = await service.ingest({
      userId: null,
      deviceId: DEVICE,
      now: NOW,
      events: [
        imp('evt_00000001'),
        open('evt_00000002'),
        ev({
          id: 'evt_00000003',
          type: 'dwell',
          entityType: 'CAR',
          entityId: 'car-1',
          dwellMs: 31_000,
        }),
        ev({ id: 'evt_00000004', type: 'search', section: 'cars', query: 'كامري 2020' }),
        ev({
          id: 'evt_00000005',
          type: 'filter_apply',
          section: 'cars',
          filters: { make: 'Toyota' },
        }),
      ],
    });
    expect(res).toEqual({ accepted: 5, dropped: 0 });
    expect(counts()).toEqual({
      [field('LISTING', 'car-1', 'impressions')]: '2',
      [field('LISTING', 'car-1', 'detailOpens')]: '2',
    });
  });

  it('drops old, future, short-dwell, duplicate, own, hidden and unknown-listing events', async () => {
    const { service, counts } = setup();
    const res = await service.ingest({
      userId: 'seller-1',
      deviceId: null,
      now: NOW,
      events: [
        svc('evt_old00001'),
        { ...svc('evt_old00002'), at: '2026-12-12T07:00:00.000Z' },
        { ...svc('evt_fut00003'), at: '2026-12-13T08:10:00.000Z' },
        ev({
          id: 'evt_dwl00004',
          type: 'dwell',
          entityType: 'CAR',
          entityId: 'car-1',
          dwellMs: 4_000,
        }),
        svc('evt_old00001'),
        imp('evt_own00006', 'car-1'),
        imp('evt_hid00007', 'car-hidden'),
        imp('evt_unk00008', 'car-404'),
      ],
    });
    // Only the first impression on the service stays; the seller's own car is dropped.
    expect(res).toEqual({ accepted: 1, dropped: 7 });
    expect(counts()).toEqual({ [field('CAR_SERVICE', 'svc-1', 'impressions')]: '2' });
  });

  it('counts a batch sent twice once (G21)', async () => {
    const { service, counts } = setup();
    const batch = [imp('evt_00000001'), open('evt_00000002')];
    await service.ingest({ userId: null, deviceId: DEVICE, events: batch, now: NOW });
    const again = await service.ingest({ userId: null, deviceId: DEVICE, events: batch, now: NOW });
    expect(again).toEqual({ accepted: 0, dropped: 2 });
    expect(counts()[field('LISTING', 'car-1', 'impressions')]).toBe('2');
  });

  it('counts one impression per listing in a session and one open per hour', async () => {
    const { service, counts } = setup();
    await service.ingest({
      userId: null,
      deviceId: DEVICE,
      now: NOW,
      events: [
        imp('evt_00000001', 'car-1', 'hs_1'),
        imp('evt_00000002', 'car-1', 'hs_1'),
        imp('evt_00000003', 'car-1', 'hs_2'),
        open('evt_00000004'),
        open('evt_00000005'),
      ],
    });
    expect(counts()).toEqual({
      [field('LISTING', 'car-1', 'impressions')]: '4',
      [field('LISTING', 'car-1', 'detailOpens')]: '2',
    });
  });

  it('counts an open by a new account half', async () => {
    const { service, counts } = setup({
      user: { createdAt: new Date('2026-12-13T06:00:00.000Z'), phoneVerifiedAt: null },
    });
    await service.ingest({
      userId: 'buyer-1',
      deviceId: null,
      now: NOW,
      events: [open('evt_00000001')],
    });
    expect(counts()).toEqual({ [field('LISTING', 'car-1', 'detailOpens')]: '1' });
  });

  it('records nothing when the kill switch is on', async () => {
    const { service, counts, findMany } = setup();
    process.env.HOME_FEED_EVENTS_DISABLED = 'true';
    try {
      const res = await service.ingest({
        userId: null,
        deviceId: DEVICE,
        now: NOW,
        events: [imp('evt_00000001')],
      });
      expect(res).toEqual({ accepted: 0, dropped: 1 });
    } finally {
      delete process.env.HOME_FEED_EVENTS_DISABLED;
    }
    expect(findMany).not.toHaveBeenCalled();
    expect(counts()).toEqual({});
  });

  it('answers 202 with everything dropped when the database fails', async () => {
    const { service, findMany } = setup();
    findMany.mockRejectedValueOnce(new Error('db down'));
    await expect(
      service.ingest({ userId: null, deviceId: DEVICE, now: NOW, events: [imp('evt_00000001')] }),
    ).resolves.toEqual({ accepted: 0, dropped: 1 });
  });

  describe('interests (plan 4.3)', () => {
    const sum = (deltas: readonly InterestDelta[]) => {
      const out: Record<string, number> = {};
      for (const d of deltas)
        out[`${d.dimension}=${d.key}`] = (out[`${d.dimension}=${d.key}`] ?? 0) + d.weight;
      return out;
    };

    it('learns from an open, a long stay, a search and a filter, but not from impressions', async () => {
      const { service, apply } = setup();
      await service.ingest({
        userId: null,
        deviceId: DEVICE,
        now: NOW,
        events: [
          imp('evt_00000001'),
          open('evt_00000002'),
          ev({
            id: 'evt_00000003',
            type: 'dwell',
            entityType: 'CAR',
            entityId: 'car-1',
            dwellMs: 31_000,
          }),
          ev({
            id: 'evt_00000004',
            type: 'search',
            section: 'cars',
            query: 'كامري 0501234567 a@b.com',
          }),
          ev({
            id: 'evt_00000005',
            type: 'filter_apply',
            section: 'cars',
            filters: { make: 'Nissan', color: 'red' },
          }),
        ],
      });
      expect(apply).toHaveBeenCalledTimes(1);
      const [subject, deltas, searches] = apply.mock.calls[0];
      expect(subject).toEqual({ type: 'DEVICE', id: DEVICE });
      // open 1 + dwell 2 on the car; search 3 + filter 2 on the section.
      expect(sum(deltas)).toEqual({
        'section=cars': 8,
        'brand=Toyota': 3,
        'model=cars:Camry': 3,
        'price_band=cars:3000': 3,
        'governorate=1': 3,
        'brand=Nissan': 2,
      });
      const at = new Date('2026-12-13T07:59:00.000Z');
      expect(searches).toEqual([
        { section: 'cars', query: 'كامري', filters: null, at },
        { section: 'cars', query: null, filters: { make: 'Nissan' }, at },
      ]);
    });

    it('learns from the same listing once an hour and counts a new account half', async () => {
      const { service, apply } = setup({
        user: { createdAt: new Date('2026-12-13T07:00:00.000Z'), phoneVerifiedAt: NOW },
      });
      await service.ingest({
        userId: 'buyer-1',
        deviceId: null,
        now: NOW,
        events: [open('evt_00000001')],
      });
      await service.ingest({
        userId: 'buyer-1',
        deviceId: null,
        now: NOW,
        events: [open('evt_00000002')],
      });
      expect(apply.mock.calls[0][1].length).toBeGreaterThan(0);
      expect(apply.mock.calls[0][1].every((d) => d.weight === 0.5)).toBe(true);
      expect(apply.mock.calls[1][1]).toEqual([]);
    });

    it('writes nothing for a viewer with personalization off, but still counts the stats', async () => {
      const { service, counts, executeRaw, createSearches } = setup({
        setting: { enabled: false },
      });
      await service.ingest({
        userId: null,
        deviceId: DEVICE,
        now: NOW,
        events: [
          open('evt_00000001'),
          ev({ id: 'evt_00000002', type: 'search', section: 'cars', query: 'x' }),
        ],
      });
      expect(executeRaw).not.toHaveBeenCalled();
      expect(createSearches).not.toHaveBeenCalled();
      expect(counts()).toEqual({ [field('LISTING', 'car-1', 'detailOpens')]: '2' });
    });

    it('writes the interests and the searches for a viewer with personalization on', async () => {
      const { service, executeRaw, createSearches } = setup();
      await service.ingest({
        userId: null,
        deviceId: DEVICE,
        now: NOW,
        events: [
          open('evt_00000001'),
          ev({ id: 'evt_00000002', type: 'search', section: 'cars', query: 'x' }),
        ],
      });
      expect(executeRaw).toHaveBeenCalledTimes(1);
      expect(createSearches).toHaveBeenCalledTimes(1);
    });
  });
});
