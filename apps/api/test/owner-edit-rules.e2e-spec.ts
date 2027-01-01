import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { ListingStatus } from '@prisma/client';
import { closeTestApp, createTestApp, getPrisma, getValidListingPayload, registerUser } from './setup';
import { BUS, EQUIPMENT, LOCATION, PART, SERVICE, seedAdLocation } from './helpers/ad-payloads';
import { freshImageUrl } from './helpers/test-images';

const LOCKED_MESSAGE = 'لا يمكن تعديل إعلان موقوف أو مباع';
const LOCKED: ListingStatus[] = ['SOLD', 'SUSPENDED'];
const EDITABLE = Object.values(ListingStatus).filter((status) => !LOCKED.includes(status));

const rentalBus = () => ({ ...BUS, dealType: 'RENTAL', price: undefined, dailyPrice: 60 });
const rentalEquipment = () => ({ ...EQUIPMENT, dealType: 'RENTAL', price: undefined, dailyPrice: 80 });

interface StoredAd {
  status: ListingStatus;
  title: string;
  images: { id: string; url: string }[];
}

interface Section {
  name: string;
  payload: () => object | Promise<object>;
  setStatus: (id: string, status: ListingStatus) => Promise<unknown>;
  read: (id: string) => Promise<StoredAd>;
}

const STORED = {
  select: { status: true, title: true, images: { select: { id: true, url: true }, orderBy: { order: 'asc' } } },
} as const;

const SECTIONS: Section[] = [
  {
    name: 'listings',
    payload: () => getValidListingPayload(LOCATION),
    setStatus: (id, status) => getPrisma().listing.update({ where: { id }, data: { status } }),
    read: (id) => getPrisma().listing.findUniqueOrThrow({ where: { id }, ...STORED }),
  },
  {
    name: 'buses',
    payload: () => BUS,
    setStatus: (id, status) => getPrisma().busListing.update({ where: { id }, data: { status } }),
    read: (id) => getPrisma().busListing.findUniqueOrThrow({ where: { id }, ...STORED }),
  },
  {
    name: 'equipment',
    payload: () => EQUIPMENT,
    setStatus: (id, status) => getPrisma().equipmentListing.update({ where: { id }, data: { status } }),
    read: (id) => getPrisma().equipmentListing.findUniqueOrThrow({ where: { id }, ...STORED }),
  },
  {
    name: 'parts',
    payload: () => PART,
    setStatus: (id, status) => getPrisma().sparePart.update({ where: { id }, data: { status } }),
    read: (id) => getPrisma().sparePart.findUniqueOrThrow({ where: { id }, ...STORED }),
  },
  {
    name: 'services',
    payload: () => SERVICE,
    setStatus: (id, status) => getPrisma().carService.update({ where: { id }, data: { status } }),
    read: (id) => getPrisma().carService.findUniqueOrThrow({ where: { id }, ...STORED }),
  },
];

const casesFor = (statuses: ListingStatus[]) =>
  SECTIONS.flatMap((section) => statuses.map((status) => ({ section, name: section.name, status })));

describe('what an owner may edit (e2e)', () => {
  let app: INestApplication;
  let token: string;

  beforeAll(async () => {
    app = await createTestApp();
    await seedAdLocation(getPrisma());
  });

  beforeEach(async () => {
    token = (await registerUser()).accessToken;
  });

  afterAll(closeTestApp);

  const send = (method: 'get' | 'post' | 'patch' | 'delete', path: string, body?: object) =>
    request(app.getHttpServer())[method](`/api/${path}`).set('Authorization', `Bearer ${token}`).send(body);

  async function create(path: string, ad: object): Promise<{ id: string; version: number }> {
    const { status, body } = await send('post', path, ad);
    expect(status).toBe(201);
    return body;
  }

  const removeImagePath = (section: string, id: string, imageId: string) =>
    section === 'listings' ? `uploads/listings/${id}/images/${imageId}` : `uploads/${section}/images/${imageId}`;

  describe.each(casesFor(LOCKED))('$name $status', ({ section, name, status }) => {
    it('refuses every edit of the fields and the images, and keeps the ad as it was', async () => {
      const { id, version } = await create(name, await section.payload());
      await section.setStatus(id, status);
      const before = await section.read(id);
      const [image] = before.images;

      const answers = [
        await send('patch', `${name}/${id}`, { title: 'Changed after the sale', version }),
        await send('post', `uploads/${name}/${id}/images/url`, { url: freshImageUrl('late') }),
        await send('patch', `uploads/${name}/${id}/images/reorder`, { imageIds: [image.id] }),
        await send('delete', removeImagePath(name, id, image.id)),
      ];

      expect(answers.map(({ status: code, body }) => [code, body.message])).toEqual(
        answers.map(() => [403, LOCKED_MESSAGE]),
      );
      expect(await section.read(id)).toEqual(before);
    });
  });

  describe.each(casesFor(EDITABLE))('$name $status', ({ section, name, status }) => {
    it('takes the edits, and the status stays', async () => {
      const { id, version } = await create(name, await section.payload());
      await section.setStatus(id, status);
      const [first] = (await section.read(id)).images;

      const edited = await send('patch', `${name}/${id}`, { title: 'Title after the edit', version });
      const second = freshImageUrl('second');
      const added = await send('post', `uploads/${name}/${id}/images/url`, { url: second });
      const reordered = await send('patch', `uploads/${name}/${id}/images/reorder`, {
        imageIds: [added.body.id, first.id],
      });
      const removed = await send('delete', removeImagePath(name, id, first.id));

      expect([edited, added, reordered, removed].map((answer) => answer.status)).toEqual([200, 201, 200, 200]);
      expect(await section.read(id)).toEqual({
        status,
        title: 'Title after the edit',
        images: [{ id: added.body.id, url: second }],
      });
    });
  });

  describe.each([
    { section: 'buses', ad: BUS },
    { section: 'equipment', ad: EQUIPMENT },
  ])('/$section own image routes', ({ section, ad }) => {
    it.each(LOCKED)('refuse a %s ad', async (status) => {
      const { id } = await create(section, ad);
      const { setStatus, read } = SECTIONS.find(({ name }) => name === section)!;
      await setStatus(id, status);
      const before = await read(id);

      const added = await send('post', `${section}/${id}/images`, { urls: [freshImageUrl('late')] });
      const removed = await send('delete', `${section}/images/${before.images[0].id}`);

      expect([added, removed].map(({ status: code, body }) => [code, body.message])).toEqual([
        [403, LOCKED_MESSAGE],
        [403, LOCKED_MESSAGE],
      ]);
      expect(await read(id)).toEqual(before);
    });
  });

  it.each([
    { section: 'buses', ad: BUS },
    { section: 'equipment', ad: EQUIPMENT },
  ])('a status sent on a sold $section ad keeps its own answer', async ({ section, ad }) => {
    const { id, version } = await create(section, ad);
    await SECTIONS.find(({ name }) => name === section)!.setStatus(id, 'SOLD');

    const { status, body } = await send('patch', `${section}/${id}`, { status: 'ACTIVE', version });

    expect([status, body.code]).toEqual([400, 'INVALID_STATUS_TRANSITION']);
  });

  describe.each([
    { section: 'buses', ad: rentalBus },
    { section: 'equipment', ad: rentalEquipment },
  ])('a rented $section ad', ({ section, ad }) => {
    async function rented() {
      const created = await create(section, ad());
      await SECTIONS.find(({ name }) => name === section)!.setStatus(created.id, 'RENTED');
      return created;
    }

    it('cannot become an ad for sale', async () => {
      const { id, version } = await rented();

      const { status, body } = await send('patch', `${section}/${id}`, { dealType: 'SALE', price: 9000, version });

      expect(status).toBe(400);
      expect(body.fieldErrors).toEqual([{ field: 'dealType', code: 'INVALID_CHOICE' }]);
    });

    it('takes an edit that sends its own deal type again', async () => {
      const { id, version } = await rented();

      const { status, body } = await send('patch', `${section}/${id}`, { dealType: 'RENTAL', dailyPrice: 75, version });

      expect([status, body.status, Number(body.dailyPrice)]).toEqual([200, 'RENTED', 75]);
    });
  });

  describe('a deleted bus', () => {
    async function deletedBus() {
      const { id } = await create('buses', BUS);
      const [image] = (await SECTIONS[1].read(id)).images;
      expect((await send('delete', `buses/${id}`)).status).toBe(200);
      return { id, imageId: image.id };
    }

    it('leaves my listings, and its count', async () => {
      const kept = await create('buses', { ...BUS, title: 'Coaster that stays listed', plateNumber: '77 KP' });
      await deletedBus();

      const { body } = await send('get', 'buses/my');

      expect(body.items.map((bus: { id: string }) => bus.id)).toEqual([kept.id]);
      expect(body.meta.total).toBe(1);
    });

    it('takes no image changes', async () => {
      const { id, imageId } = await deletedBus();

      const added = await send('post', `buses/${id}/images`, { urls: [freshImageUrl('late')] });
      const removed = await send('delete', `buses/images/${imageId}`);

      expect([added.status, removed.status]).toEqual([404, 404]);
    });
  });
});
