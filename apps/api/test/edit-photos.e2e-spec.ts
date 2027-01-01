import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { CloudinaryService } from '../src/cloudinary/cloudinary.service';
import { closeTestApp, createTestApp, getPrisma, getValidListingPayload, registerUser } from './setup';
import { BUS, EQUIPMENT, LOCATION, PART, SERVICE, seedAdLocation } from './helpers/ad-payloads';
import { freshUploadUrl } from './helpers/test-images';

interface Section {
  path: string;
  payload: (images: string[]) => object | Promise<object>;
  photosOf: (adId: string) => Promise<{ url: string; isPrimary: boolean }[]>;
}

const PHOTO = { select: { url: true, isPrimary: true }, orderBy: { order: 'asc' } } as const;

const SECTIONS: Section[] = [
  {
    path: 'listings',
    payload: (images) => getValidListingPayload({ ...LOCATION, images }),
    photosOf: (listingId) => getPrisma().listingImage.findMany({ where: { listingId }, ...PHOTO }),
  },
  {
    path: 'buses',
    payload: (images) => ({ ...BUS, images }),
    photosOf: (busListingId) => getPrisma().busListingImage.findMany({ where: { busListingId }, ...PHOTO }),
  },
  {
    path: 'equipment',
    payload: (images) => ({ ...EQUIPMENT, images }),
    photosOf: (equipmentListingId) =>
      getPrisma().equipmentListingImage.findMany({ where: { equipmentListingId }, ...PHOTO }),
  },
  {
    path: 'parts',
    payload: (images) => ({ ...PART, images }),
    photosOf: (sparePartId) => getPrisma().sparePartImage.findMany({ where: { sparePartId }, ...PHOTO }),
  },
  {
    path: 'services',
    payload: (images) => ({ ...SERVICE, images }),
    photosOf: (carServiceId) => getPrisma().carServiceImage.findMany({ where: { carServiceId }, ...PHOTO }),
  },
];

describe('saving photos with an edit (e2e)', () => {
  let app: INestApplication;
  let destroy: jest.SpyInstance;

  beforeAll(async () => {
    app = await createTestApp();
    await seedAdLocation(getPrisma());
    destroy = jest.spyOn(app.get(CloudinaryService), 'delete').mockResolvedValue(undefined);
  });

  beforeEach(() => destroy.mockClear());

  afterAll(closeTestApp);

  const send = (token: string, method: 'post' | 'patch', path: string, body: object) =>
    request(app.getHttpServer())[method](`/api/${path}`).set('Authorization', `Bearer ${token}`).send(body);

  const urls = (photos: { url: string }[]) => photos.map(({ url }) => url);

  describe.each(SECTIONS)('$path', ({ path, payload, photosOf }) => {
    async function adWithTwoPhotos() {
      const token: string = (await registerUser()).accessToken;
      const [cover, side] = [freshUploadUrl('cover'), freshUploadUrl('side')];
      const { status, body } = await send(token, 'post', path, await payload([cover, side]));
      expect([status, body.message]).toEqual([201, undefined]);
      return { token, id: body.id as string, version: body.version as number, cover, side };
    }

    it('replaces the photos in the order sent and deletes only the dropped file', async () => {
      const { token, id, version, side } = await adWithTwoPhotos();
      const added = freshUploadUrl('added');

      const answer = await send(token, 'patch', `${path}/${id}`, { images: [added, side], version });

      expect(answer.status).toBe(200);
      expect(await photosOf(id)).toEqual([
        { url: added, isPrimary: true },
        { url: side, isPrimary: false },
      ]);
      expect(destroy.mock.calls).toEqual([[expect.stringContaining('carone/listings/cover-'), 'image']]);
    });

    it('leaves the photos alone when the edit sends none', async () => {
      const { token, id, version, cover, side } = await adWithTwoPhotos();

      const answer = await send(token, 'patch', `${path}/${id}`, { title: 'A newer title', version });

      expect(answer.status).toBe(200);
      expect(urls(await photosOf(id))).toEqual([cover, side]);
      expect(destroy).not.toHaveBeenCalled();
    });

    it('keeps every photo when the edit is refused', async () => {
      const { token, id, version, cover, side } = await adWithTwoPhotos();
      const theirs = await adWithTwoPhotos();

      const stale = await send(token, 'patch', `${path}/${id}`, {
        images: [freshUploadUrl('late')],
        version: version + 5,
      });
      const borrowed = await send(token, 'patch', `${path}/${id}`, { images: [theirs.cover], version });
      const emptied = await send(token, 'patch', `${path}/${id}`, { images: [], version });

      expect([stale.status, borrowed.status, emptied.status]).toEqual([409, 400, 400]);
      expect(urls(await photosOf(id))).toEqual([cover, side]);
      expect(destroy).not.toHaveBeenCalled();
    });
  });

  it('lets a wanted ad drop every photo', async () => {
    const token: string = (await registerUser()).accessToken;
    const ad = await getValidListingPayload({ ...LOCATION, images: [freshUploadUrl('wanted')], dealType: 'WANTED' });
    const { body } = await send(token, 'post', 'listings', ad);

    const answer = await send(token, 'patch', `listings/${body.id}`, { images: [], version: body.version });

    expect(answer.status).toBe(200);
    expect(await getPrisma().listingImage.count({ where: { listingId: body.id } })).toBe(0);
  });
});
