import { INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bull';
import type { Queue } from 'bull';
import type { MeiliSearch } from 'meilisearch';
import request from 'supertest';
import {
  closeTestApp,
  createTestApp,
  getPrisma,
  getTestBrandAndModel,
  getValidListingPayload,
  registerAdmin,
  uniqueId,
} from '../setup';
import { testImageUrl } from '../helpers/test-images';
import { OutboxRelayService } from '../../src/search/outbox-relay.service';
import { MEILI_CLIENT } from '../../src/search/meili.provider';
import { SEARCH_SYNC_JOB_OPTIONS, SEARCH_SYNC_QUEUE } from '../../src/search/search.constants';
import { FEED_PROJECTION_QUEUE } from '../../src/home-feed/home-feed.constants';
import { INDEX_TO_DELEGATE, INDEX_TO_ENTITY_TYPE, SearchableIndex } from '../../src/search/search-visibility';
import type { LegacyHomeFeedResponse } from '../../src/home-feed/api/legacy-home-feed';
import { CONTRACT_HEADERS, createChainUser, getSeededLocation, waitForMeiliTasks } from './chain-helpers';
import { ServiceGate } from '../helpers/service-gate';

type Seller = Awaited<ReturnType<typeof createChainUser>>;
type Location = Awaited<ReturnType<typeof getSeededLocation>>;

interface Listed {
  id: string;
}

interface Section {
  index: SearchableIndex;
  path: string;
  payload(location: Location): object | Promise<object>;
}

const SECTIONS: Section[] = [
  {
    index: 'listings',
    path: '/api/listings',
    payload: (location) => getValidListingPayload(location),
  },
  {
    index: 'buses',
    path: '/api/buses',
    payload: (location) => ({
      description: 'Clean 30-seat bus ready for operation',
      dealType: 'SALE',
      hasContract: false,
      busType: 'COASTER',
      make: 'Toyota',
      model: 'Coaster',
      year: 2022,
      capacity: 30,
      mileage: 50000,
      condition: 'USED',
      price: 18000,
      images: [testImageUrl('bus')],
      ...location,
    }),
  },
  {
    index: 'equipment',
    path: '/api/equipment',
    payload: (location) => ({
      description: 'Excavator in working condition in Muscat',
      equipmentType: 'EXCAVATOR',
      dealType: 'SALE',
      make: 'Caterpillar',
      model: '320D',
      year: 2022,
      condition: 'USED',
      price: 25000,
      images: [testImageUrl('eq')],
      ...location,
    }),
  },
  {
    index: 'operators',
    path: '/api/operators',
    payload: (location) => ({
      description: 'Experienced operator available in Muscat',
      operatorType: 'OPERATOR',
      experienceYears: 5,
      equipmentTypes: ['EXCAVATOR'],
      specializations: ['تسوية أراضي'],
      certifications: ['HEAVY_LICENSE'],
      dailyRate: 35,
      ...location,
    }),
  },
  {
    index: 'parts',
    path: '/api/parts',
    payload: (location) => ({
      description: 'Original part in its box',
      partCategory: 'BRAKES',
      dealType: 'SALE',
      condition: 'NEW',
      partNumber: '04465-33471',
      isOriginal: true,
      price: 45,
      compatibleMakes: ['Toyota'],
      compatibleModels: ['كامري'],
      images: [testImageUrl('part')],
      ...location,
    }),
  },
  {
    index: 'services',
    path: '/api/services',
    payload: (location) => ({
      description: 'Full periodic maintenance and oil change',
      serviceType: 'MAINTENANCE',
      providerType: 'WORKSHOP',
      providerName: 'Al Noor Garage',
      specializations: ['OIL_AND_FILTERS'],
      priceFrom: 15,
      images: [testImageUrl('service')],
      ...location,
    }),
  },
];

const sectionOf = (index: SearchableIndex): Section => {
  const section = SECTIONS.find((candidate) => candidate.index === index);
  if (!section) throw new Error(`No section for ${index}`);
  return section;
};

const EVERYWHERE = { index: true, search: true, sections: true, suggestions: true, list: true, homeFeed: true };
const NOWHERE = { index: false, search: false, sections: false, suggestions: false, list: false, homeFeed: false };

describe('Chain Test — a listing nobody may see is not found anywhere (Real Meilisearch)', () => {
  const realMeiliHost = process.env.MEILI_HOST;
  let gate: ServiceGate;
  let app: INestApplication;
  let location: Location;
  let admin: Awaited<ReturnType<typeof registerAdmin>>;

  beforeAll(async () => {
    if (!realMeiliHost) throw new Error('MEILI_HOST is not set: chain tests need a real Meilisearch');
    gate = new ServiceGate(new URL(realMeiliHost));
    await gate.open();
    process.env.MEILI_HOST = gate.url;
    app = await createTestApp({ useRealMeili: true, enforceClientContract: true });
    location = await getSeededLocation(getPrisma());
    await getTestBrandAndModel();
    // Before any part is created: the server keeps the names of the makes in memory from then on.
    await getPrisma().brand.updateMany({ where: { name: 'Toyota' }, data: { nameAr: 'تويوتا' } });
    admin = await registerAdmin();
  });

  afterAll(async () => {
    await closeTestApp();
    await gate.close();
    process.env.MEILI_HOST = realMeiliHost;
  });

  afterEach(() => gate.open());

  const http = () => request(app.getHttpServer());
  const searchQueue = () => app.get<Queue>(getQueueToken(SEARCH_SYNC_QUEUE));

  async function waitForEmptyQueues(timeoutMs = 60_000): Promise<void> {
    const queues = [searchQueue(), app.get<Queue>(getQueueToken(FEED_PROJECTION_QUEUE))];
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const counts = await Promise.all(queues.map((queue) => queue.getJobCounts()));
      if (counts.every(({ waiting, active, delayed }) => waiting + active + delayed === 0)) return;
      if (Date.now() > deadline) throw new Error(`Queues still busy: ${JSON.stringify(counts)}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  /** Runs every written event through the real relay, queue and worker, up to the applied index write. */
  async function syncEverything(): Promise<void> {
    await app.get(OutboxRelayService).processOutboxEvents();
    await waitForEmptyQueues();
    await waitForMeiliTasks(app.get<MeiliSearch>(MEILI_CLIENT));
  }

  async function createListing(section: Section, seller: Seller, extra: object = {}) {
    const word = `zq${uniqueId().replace(/\W|_/g, '').slice(-12)}`;
    const response = await http()
      .post(section.path)
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .set(CONTRACT_HEADERS)
      .send({ ...(await section.payload(location)), title: `${word} للبيع`, ...extra });
    expect(response.status).toBe(201);
    const { id }: Listed = response.body;
    return { id, word };
  }

  async function idsAt(path: string): Promise<string[]> {
    const response = await http().get(path).set(CONTRACT_HEADERS).expect(200);
    const items: Listed[] = response.body.items ?? response.body;
    return items.map((item) => item.id);
  }

  async function isIndexed(index: SearchableIndex, id: string): Promise<boolean> {
    const found = await app
      .get<MeiliSearch>(MEILI_CLIENT)
      .index(index)
      .getDocuments<Listed>({ limit: 1000, fields: ['id'] });
    return found.results.some((document) => document.id === id);
  }

  async function homeFeedIds(): Promise<string[]> {
    const response = await http().get('/api/home/feed').expect(200);
    const feed: LegacyHomeFeedResponse = response.body;
    return feed.items.flatMap((entry) =>
      entry.kind === 'card' ? [entry.id] : entry.strip.items.map((item) => item.id),
    );
  }

  /** Every public place that could show the listing. */
  async function whereFound(section: Section, { id, word }: { id: string; word: string }) {
    const sectionView = await http().get(`/api/search?q=${word}&view=sections`).set(CONTRACT_HEADERS).expect(200);
    const sections: { items: Listed[] }[] = sectionView.body.sections;
    return {
      index: await isIndexed(section.index, id),
      search: (await idsAt(`/api/search?q=${word}&entityType=${section.index}`)).includes(id),
      sections: sections.some(({ items }) => items.some((item) => item.id === id)),
      suggestions: (await idsAt(`/api/search/autocomplete?q=${word}`)).includes(id),
      list: (await idsAt(section.path)).includes(id),
      homeFeed: (await homeFeedIds()).includes(id),
    };
  }

  function moderate(section: Section, id: string, command: 'hide' | 'restore') {
    return http()
      .post(`/api/admin/listings/${INDEX_TO_DELEGATE[section.index]}/${id}/${command}`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ reason: 'chain test' })
      .expect(200);
  }

  async function deleteAsOwner(section: Section, id: string, seller: Seller): Promise<void> {
    const response = await http()
      .delete(`${section.path}/${id}`)
      .set('Authorization', `Bearer ${seller.accessToken}`)
      .send({});
    expect(response.status).toBe(200);
    if (section.index !== 'operators') return;
    // An operator is deleted only when an admin approves the owner's request.
    const { id: requestId }: Listed = response.body.request;
    await http()
      .patch(`/api/admin/operators/deletion-requests/${requestId}`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ decision: 'APPROVED' })
      .expect(200);
  }

  /** Buses and equipment take the status in an edit; the other sections have a command for it. */
  async function changeStatus(section: Section, id: string, seller: Seller, status: 'ARCHIVED' | 'ACTIVE') {
    const authorization = `Bearer ${seller.accessToken}`;
    const detail = await http().get(`${section.path}/${id}`).set('Authorization', authorization).expect(200);
    const { version }: { version: number } = detail.body;
    const path = `${section.path}/${id}`;
    const change = ['buses', 'equipment'].includes(section.index)
      ? http().patch(path).send({ status, version })
      : http().post(`${path}/${status === 'ARCHIVED' ? 'archive' : 'restore'}`).send({ version });
    const response = await change.set('Authorization', authorization).set(CONTRACT_HEADERS);
    expect(response.body).toMatchObject({ id, status });
  }

  describe.each(SECTIONS)('$index', (section) => {
    it('is found nowhere after the owner deletes it', async () => {
      const seller = await createChainUser(getPrisma());
      const listing = await createListing(section, seller);
      await syncEverything();
      expect(await whereFound(section, listing)).toEqual(EVERYWHERE);

      await deleteAsOwner(section, listing.id, seller);
      await syncEverything();

      expect(await whereFound(section, listing)).toEqual(NOWHERE);
    });

    it('disappears when an admin hides it, before the index has caught up, and comes back when restored', async () => {
      const listing = await createListing(section, await createChainUser(getPrisma()));
      await syncEverything();
      expect(await whereFound(section, listing)).toEqual(EVERYWHERE);

      await moderate(section, listing.id, 'hide');
      const beforeSync = await whereFound(section, listing);
      expect(beforeSync).toMatchObject({ index: true, search: false, sections: false, list: false, homeFeed: false });
      await syncEverything();
      expect(await whereFound(section, listing)).toEqual(NOWHERE);

      await moderate(section, listing.id, 'restore');
      await syncEverything();
      expect(await whereFound(section, listing)).toEqual(EVERYWHERE);
    });
  });

  const WANTED = { dealType: 'WANTED', images: [] };
  const OWNER_STOPS: { ad: string; index: SearchableIndex; extra: object }[] = [
    { ad: 'a car for sale', index: 'listings', extra: {} },
    { ad: 'a WANTED car', index: 'listings', extra: WANTED },
    { ad: 'a part for sale', index: 'parts', extra: {} },
    { ad: 'a WANTED part', index: 'parts', extra: WANTED },
    { ad: 'a service', index: 'services', extra: {} },
    { ad: 'a bus for sale', index: 'buses', extra: {} },
    { ad: 'equipment for sale', index: 'equipment', extra: {} },
    { ad: 'WANTED equipment', index: 'equipment', extra: { ...WANTED, budgetMax: 9000, quantity: 1 } },
  ];

  it.each(OWNER_STOPS)('$ad: archived by the owner, then restored', async ({ index, extra }) => {
    const section = sectionOf(index);
    const seller = await createChainUser(getPrisma());
    const listing = await createListing(section, seller, extra);
    await syncEverything();
    const whenPublic = await whereFound(section, listing);
    expect(whenPublic).toMatchObject({ index: true, search: true, list: true });

    await changeStatus(section, listing.id, seller, 'ARCHIVED');
    await syncEverything();
    expect(await whereFound(section, listing)).toEqual(NOWHERE);

    await changeStatus(section, listing.id, seller, 'ACTIVE');
    await syncEverything();
    expect(await whereFound(section, listing)).toEqual(whenPublic);
  });

  it('a suspended account takes its listings in all sections with it, and they return with it', async () => {
    const seller = await createChainUser(getPrisma());
    const listings = [];
    for (const section of SECTIONS) listings.push({ section, listing: await createListing(section, seller) });
    const setAccount = async (command: 'suspend' | 'unsuspend', status: string) => {
      await http()
        .post(`/api/admin/users/${seller.user.id}/${command}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ reason: 'chain test of the account' })
        .expect(200);
      const user = await getPrisma().user.findUnique({ where: { id: seller.user.id } });
      expect(user?.status).toBe(status);
      await waitForAccountEvents(listings.length);
      await syncEverything();
    };
    const everyListing = async () => {
      const places = [];
      for (const { section, listing } of listings) places.push(await whereFound(section, listing));
      return places;
    };
    await syncEverything();

    await setAccount('suspend', 'SUSPENDED');
    expect(await everyListing()).toEqual(SECTIONS.map(() => NOWHERE));

    await setAccount('unsuspend', 'ACTIVE');
    expect(await everyListing()).toEqual(SECTIONS.map(() => EVERYWHERE));
  });

  /** The listings of an account change in a listener that runs after the admin's request has answered. */
  async function waitForAccountEvents(count: number): Promise<void> {
    const deadline = Date.now() + 10_000;
    while ((await getPrisma().outboxEvent.count({ where: { status: 'PENDING' } })) < count) {
      if (Date.now() > deadline) throw new Error('The account change wrote no events');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  describe('events that repeat or arrive in the wrong order', () => {
    const parts = sectionOf('parts');
    const deliver = async (id: string, actions: ('UPSERT' | 'DELETE')[]) => {
      for (const action of actions) {
        await searchQueue().add(
          'sync-entity',
          { entityId: id, entityType: INDEX_TO_ENTITY_TYPE.parts, action },
          SEARCH_SYNC_JOB_OPTIONS,
        );
      }
      await syncEverything();
    };

    it('an old update delivered after the hide does not bring the listing back', async () => {
      const listing = await createListing(parts, await createChainUser(getPrisma()));
      await syncEverything();
      await moderate(parts, listing.id, 'hide');
      await syncEverything();

      await deliver(listing.id, ['UPSERT', 'UPSERT']);

      expect(await whereFound(parts, listing)).toEqual(NOWHERE);
    });

    it('an old delete delivered after the restore does not remove the listing', async () => {
      const listing = await createListing(parts, await createChainUser(getPrisma()));
      await syncEverything();

      await deliver(listing.id, ['DELETE', 'UPSERT', 'DELETE']);

      expect(await whereFound(parts, listing)).toEqual(EVERYWHERE);
    });
  });

  it('a listing hidden while Meilisearch is down stays hidden, and leaves the index when it is back', async () => {
    const parts = sectionOf('parts');
    const listing = await createListing(parts, await createChainUser(getPrisma()));
    await syncEverything();

    await gate.close();
    await moderate(parts, listing.id, 'hide');
    await app.get(OutboxRelayService).processOutboxEvents();
    const searchDuringOutage = `/api/search?q=${listing.word}&entityType=parts`;
    expect(await idsAt(searchDuringOutage)).not.toContain(listing.id);
    await waitUntilRetrying();

    await gate.open();
    expect(await isIndexed('parts', listing.id)).toBe(true);
    await waitForEmptyQueues();
    await waitForMeiliTasks(app.get<MeiliSearch>(MEILI_CLIENT));
    expect(await whereFound(parts, listing)).toEqual(NOWHERE);
  });

  async function waitUntilRetrying(): Promise<void> {
    const deadline = Date.now() + 30_000;
    while ((await searchQueue().getDelayedCount()) === 0) {
      if (Date.now() > deadline) throw new Error('The failed sync was not scheduled again');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  it('a full reindex removes documents whose listing is gone', async () => {
    const meili = app.get<MeiliSearch>(MEILI_CLIENT);
    await meili.index('buses').addDocuments([{ id: 'left-behind', title: 'حافلة محذوفة', status: 'ACTIVE' }]);
    await waitForMeiliTasks(meili);

    const response = await http()
      .post('/api/search/reindex')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(201);

    expect(response.body.staleRemoved).toBeGreaterThanOrEqual(1);
    expect(await isIndexed('buses', 'left-behind')).toBe(false);
  });

  describe('what the search box of a section list promises', () => {
    let neighbourPartId: string;
    let ids: Record<SearchableIndex, string>;

    beforeAll(async () => {
      const seller = await createChainUser(getPrisma());
      await getPrisma().user.update({ where: { id: seller.user.id }, data: { displayName: 'سالم الحارثي' } });
      const idOf = async (index: SearchableIndex, title: string) =>
        (await createListing(sectionOf(index), seller, { title })).id;
      ids = {
        listings: await idOf('listings', 'سيارة عائلية نظيفة'),
        buses: await idOf('buses', 'حافلة مدرسية مكيفة'),
        equipment: await idOf('equipment', 'حفار جنزير'),
        operators: await idOf('operators', 'خبرة عشر سنوات'),
        parts: await idOf('parts', 'فحمات فرامل أمامية'),
        services: await idOf('services', 'صيانة دورية'),
      };
      const oneDigitAway = { title: 'فحمات فرامل خلفية', partNumber: '04465-33472' };
      neighbourPartId = (await createListing(sectionOf('parts'), seller, oneDigitAway)).id;
      await syncEverything();
    });

    const PROMISES: [SearchableIndex, string, string][] = [
      ['listings', 'title', 'عائلية'],
      ['listings', 'words from two fields', 'عائلية Toyota'],
      ['buses', 'title', 'مدرسية'],
      ['buses', 'make', 'Toyota'],
      ['buses', 'model', 'Coaster'],
      ['buses', 'words from two fields', 'مدرسية Coaster'],
      ['equipment', 'title', 'جنزير'],
      ['equipment', 'make', 'Caterpillar'],
      ['equipment', 'model', '320D'],
      ['services', 'title', 'دورية'],
      ['services', 'provider', 'Garage'],
      ['parts', 'title', 'فحمات'],
      ['parts', 'part number', '04465-33471'],
      ['parts', 'Arabic make', 'تويوتا'],
      ['parts', 'English make', 'Toyota'],
      ['parts', 'model', 'كامري'],
      ['parts', 'words from two fields', 'فحمات كامري'],
      ['operators', 'name', 'سالم'],
      ['operators', 'specialization', 'تسوية أراضي'],
      ['operators', 'equipment', 'حفار'],
    ];

    describe.each([
      ['Meilisearch answers', async () => undefined],
      ['Meilisearch is down', () => gate.close()],
    ])('%s', (_name, prepare) => {
      beforeEach(prepare);

      it.each(PROMISES)('%s are found by %s', async (index, _field, text) => {
        const q = encodeURIComponent(text);

        expect(await idsAt(`/api/search?q=${q}&entityType=${index}`)).toContain(ids[index]);
        expect(await idsAt(`${sectionOf(index).path}?search=${q}`)).toContain(ids[index]);
      });

      it('a part number brings only the parts that have it', async () => {
        expect(await idsAt('/api/parts?search=04465-33472')).toEqual([neighbourPartId]);
      });
    });
  });
});
