import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { CloudinaryService } from '../src/cloudinary/cloudinary.service';
import { parseStoredFile } from '../src/stored-files/stored-file';
import { StoredFilesService } from '../src/stored-files/stored-files.service';
import { closeTestApp, createTestApp, getPrisma, getValidListingPayload, registerUser } from './setup';
import { BUS, EQUIPMENT, LOCATION, OPERATOR, PART, SERVICE, seedAdLocation } from './helpers/ad-payloads';
import { TEST_CLOUDINARY_CLOUD_NAME } from './helpers/test-images';

/** A file of our own storage, as an upload would return it. */
const upload = (publicId: string, version = 1, folder = 'listings', type = 'image', ext = 'jpg') =>
  `https://res.cloudinary.com/${TEST_CLOUDINARY_CLOUD_NAME}/${type}/upload/v${version}/carone/${folder}/${publicId}.${ext}`;

const JOB = {
  description: 'We need an experienced truck driver for long-haul routes between cities',
  jobType: 'HIRING',
  employmentType: 'FULL_TIME',
  salary: 800,
  salaryPeriod: 'MONTHLY',
  experienceYears: 3,
  ...LOCATION,
};

interface Section {
  name: string;
  payload: (images: string[]) => object | Promise<object>;
  /** Puts an image row on the ad directly, as an attach made before the server refused it did. */
  plantImage: (adId: string, url: string) => Promise<{ id: string }>;
  removeImagePaths: (adId: string, imageId: string) => string[];
}

const SECTIONS: Section[] = [
  {
    name: 'listings',
    payload: (images) => getValidListingPayload({ ...LOCATION, images }),
    plantImage: (listingId, url) => getPrisma().listingImage.create({ data: { listingId, url, order: 5 } }),
    removeImagePaths: (adId, imageId) => [`uploads/listings/${adId}/images/${imageId}`],
  },
  {
    name: 'buses',
    payload: (images) => ({ ...BUS, images }),
    plantImage: (busListingId, url) => getPrisma().busListingImage.create({ data: { busListingId, url, order: 5 } }),
    removeImagePaths: (_adId, imageId) => [`uploads/buses/images/${imageId}`],
  },
  {
    name: 'equipment',
    payload: (images) => ({ ...EQUIPMENT, images }),
    plantImage: (equipmentListingId, url) =>
      getPrisma().equipmentListingImage.create({ data: { equipmentListingId, url, order: 5 } }),
    removeImagePaths: (_adId, imageId) => [`uploads/equipment/images/${imageId}`],
  },
  {
    name: 'parts',
    payload: (images) => ({ ...PART, images }),
    plantImage: (sparePartId, url) => getPrisma().sparePartImage.create({ data: { sparePartId, url, order: 5 } }),
    removeImagePaths: (_adId, imageId) => [`uploads/parts/images/${imageId}`],
  },
  {
    name: 'services',
    payload: (images) => ({ ...SERVICE, images }),
    plantImage: (carServiceId, url) => getPrisma().carServiceImage.create({ data: { carServiceId, url, order: 5 } }),
    removeImagePaths: (_adId, imageId) => [`uploads/services/images/${imageId}`],
  },
];

describe('whose an uploaded file is (e2e)', () => {
  let app: INestApplication;
  let destroy: jest.SpyInstance;
  let victim: string;
  let attacker: string;
  let attackerId: string;
  let sequence = 0;

  const unique = (name: string) => `${name}-${Date.now()}-${++sequence}`;

  beforeAll(async () => {
    app = await createTestApp();
    await seedAdLocation(getPrisma());
    destroy = jest.spyOn(app.get(CloudinaryService), 'delete').mockResolvedValue(undefined);
  });

  beforeEach(async () => {
    victim = (await registerUser()).accessToken;
    const second = await registerUser();
    attacker = second.accessToken;
    attackerId = second.user.id;
    destroy.mockClear();
  });

  afterAll(closeTestApp);

  const send = (token: string, method: 'post' | 'patch' | 'delete', path: string, body?: object) =>
    request(app.getHttpServer())[method](`/api/${path}`).set('Authorization', `Bearer ${token}`).send(body);

  async function publish(token: string, path: string, ad: object): Promise<{ id: string; version: number }> {
    const { status, body } = await send(token, 'post', path, ad);
    expect([status, body.message]).toEqual([201, undefined]);
    return body;
  }

  const refusal = ({ status, body }: request.Response) => [status, body.code];
  const REFUSED = [400, 'FILE_URL_NOT_ALLOWED'];

  describe.each(SECTIONS)('$name', ({ name, payload, plantImage, removeImagePaths }) => {
    /** The victim publishes an ad with one photo; the attacker publishes one with their own. */
    async function twoAds() {
      const photo = unique(`victim-${name}`);
      const url = upload(photo);
      const own = upload(unique(`attacker-${name}`));
      await publish(victim, name, await payload([url]));
      const theirs = await publish(attacker, name, {
        ...(await payload([own])),
        title: `Second seller ${unique(name)}`,
      });
      return { photo, url, own, theirs };
    }

    it('refuses another seller’s photo on a new ad and on an existing one', async () => {
      const { url, theirs } = await twoAds();
      const third = (await registerUser()).accessToken;

      const onNewAd = await send(third, 'post', name, await payload([url]));
      const onOwnAd = await send(attacker, 'post', `uploads/${name}/${theirs.id}/images/url`, { url });
      // The same file written without its version is still the same file.
      const respelled = await send(attacker, 'post', `uploads/${name}/${theirs.id}/images/url`, {
        url: url.replace('/v1/', '/'),
      });

      expect([onNewAd, onOwnAd, respelled].map(refusal)).toEqual([REFUSED, REFUSED, REFUSED]);
    });

    it('keeps the file when an account that does not own it removes a row that points at it', async () => {
      const { url, theirs } = await twoAds();
      for (const spelling of [url, url.replace('/v1/', '/v2/')]) {
        const planted = await plantImage(theirs.id, spelling);
        for (const path of removeImagePaths(theirs.id, planted.id)) {
          expect((await send(attacker, 'delete', path)).status).toBe(200);
        }
      }

      expect(destroy).not.toHaveBeenCalled();
    });

    it('still deletes the file of a photo nobody else uses, and lets its owner reuse it', async () => {
      const photo = unique(`reused-${name}`);
      const spare = unique(`spare-${name}`);
      const ad = await publish(victim, name, await payload([upload(photo)]));
      const added = await send(victim, 'post', `uploads/${name}/${ad.id}/images/url`, { url: upload(spare) });
      const reused = await send(victim, 'post', `uploads/${name}/${ad.id}/images/url`, { url: upload(photo) });
      expect([added.status, reused.status]).toEqual([201, 201]);

      const [path] = removeImagePaths(ad.id, added.body.id);
      expect((await send(victim, 'delete', path)).status).toBe(200);

      expect(destroy.mock.calls).toEqual([[`carone/listings/${spare}`, 'image']]);
    });
  });

  describe.each(['buses', 'equipment'])('POST /%s/:id/images', (name) => {
    const payload = (images: string[]) => ({ ...(name === 'buses' ? BUS : EQUIPMENT), images });

    it('refuses another seller’s photo and a link to another site', async () => {
      const url = upload(unique(`victim-bulk-${name}`));
      await publish(victim, name, payload([url]));
      const theirs = await publish(attacker, name, payload([upload(unique(`attacker-bulk-${name}`))]));

      const stolen = await send(attacker, 'post', `${name}/${theirs.id}/images`, { urls: [url] });
      const foreign = await send(attacker, 'post', `${name}/${theirs.id}/images`, {
        urls: ['https://elsewhere.example/photo.jpg'],
      });

      expect([stolen, foreign].map(refusal)).toEqual([REFUSED, REFUSED]);
    });
  });

  it('refuses another seller’s photo in the images of a service edit', async () => {
    const url = upload(unique('victim-edit'));
    const own = upload(unique('attacker-edit'));
    await publish(victim, 'services', { ...SERVICE, images: [url] });
    const theirs = await publish(attacker, 'services', { ...SERVICE, images: [own] });

    const stolen = await send(attacker, 'patch', `services/${theirs.id}`, {
      images: [own, url],
      version: theirs.version,
    });
    const kept = await send(attacker, 'patch', `services/${theirs.id}`, { images: [own], version: theirs.version });

    expect(refusal(stolen)).toEqual(REFUSED);
    expect(kept.status).toBe(200);
  });

  it('refuses another account’s photo as an operator picture or an avatar', async () => {
    const url = upload(unique('victim-face'));
    await publish(victim, 'operators', { ...OPERATOR, profileImageUrl: url });

    const asOperator = await send(attacker, 'post', 'operators', { ...OPERATOR, profileImageUrl: url });
    const theirs = await publish(attacker, 'operators', OPERATOR);
    const onEdit = await send(attacker, 'patch', `operators/${theirs.id}`, { profileImageUrl: url });
    const asAvatar = await send(attacker, 'patch', 'users/me', { avatarUrl: url });

    expect([asOperator, onEdit, asAvatar].map(refusal)).toEqual([REFUSED, REFUSED, REFUSED]);
  });

  it('refuses another account’s photo as an operator licence, on a new card and on an edit', async () => {
    const url = upload(unique('victim-licence'));
    await publish(victim, 'operators', { ...OPERATOR, certifications: ['ISO 9001', url] });

    const asOperator = await send(attacker, 'post', 'operators', { ...OPERATOR, certifications: [url] });
    const theirs = await publish(attacker, 'operators', OPERATOR);
    const onEdit = await send(attacker, 'patch', `operators/${theirs.id}`, { certifications: ['ISO 9001', url] });

    expect([asOperator, onEdit].map(refusal)).toEqual([REFUSED, REFUSED]);
  });

  it('deletes the files an operator edit replaced, and keeps the ones the card still shows', async () => {
    const [face, newFace, licence, keptLicence] = ['face', 'new-face', 'licence', 'kept-licence'].map((name) =>
      upload(unique(name)),
    );
    const card = await publish(attacker, 'operators', {
      ...OPERATOR,
      profileImageUrl: face,
      certifications: [licence, keptLicence],
    });

    const edit = await send(attacker, 'patch', `operators/${card.id}`, {
      profileImageUrl: newFace,
      certifications: ['ISO 9001', keptLicence],
    });

    expect(edit.status).toBe(200);
    const recorded = await getPrisma().storedFile.findMany({ where: { ownerId: attackerId } });
    expect(recorded.map((file) => file.storageKey).sort()).toEqual(
      [newFace, keptLicence].map((url) => parseStoredFile(url)?.storageKey).sort(),
    );
    expect(destroy).toHaveBeenCalledTimes(2);
  });

  describe('chat media', () => {
    /** The attacker writes to the victim about an ad, so both are in one conversation. */
    async function conversation() {
      const ad = await publish(victim, 'services', { ...SERVICE, images: [upload(unique('chat-ad'))] });
      const { body } = await send(attacker, 'post', 'chat/conversations', {
        entityType: 'CAR_SERVICE',
        entityId: ad.id,
      });
      return body.id as string;
    }

    const media = (id: string, version = 1) => upload(id, version, 'chat');

    it('refuses to send a file another account sent', async () => {
      const room = await conversation();
      const url = media(unique('victim-chat'));
      const sent = await send(victim, 'post', `chat/conversations/${room}/messages`, { type: 'IMAGE', mediaUrl: url });

      const resent = await send(attacker, 'post', `chat/conversations/${room}/messages`, {
        type: 'IMAGE',
        mediaUrl: url,
      });

      expect(sent.status).toBe(201);
      expect(refusal(resent)).toEqual(REFUSED);
    });

    it('keeps the file when a copy of it written another way is deleted', async () => {
      const room = await conversation();
      const file = unique('victim-voice');
      await send(victim, 'post', `chat/conversations/${room}/messages`, { type: 'IMAGE', mediaUrl: media(file) });
      const copy = await getPrisma().message.create({
        data: { conversationId: room, senderId: attackerId, type: 'IMAGE', content: '', mediaUrl: media(file, 2) },
      });

      expect((await send(attacker, 'delete', `chat/messages/${copy.id}`)).status).toBe(200);

      expect(destroy).not.toHaveBeenCalled();
    });
  });

  it('refuses another account’s photo as a job application file, and takes a link elsewhere', async () => {
    const photo = unique('victim-resume');
    const url = upload(photo);
    await publish(victim, 'services', { ...SERVICE, images: [url] });
    await publish(attacker, 'jobs/driver-profile', { licenseTypes: ['HEAVY'], ...LOCATION });
    const poster = (await registerUser()).accessToken;
    await publish(poster, 'jobs/employer-profile', { companyName: 'Employer', companySize: 'MEDIUM', ...LOCATION });
    const job = () => publish(poster, 'jobs', { ...JOB, title: `Driver wanted ${unique('job')}` });
    const apply = async (resumeUrl: string) =>
      send(attacker, 'post', `jobs/${(await job()).id}/apply`, { resumeUrl });

    const stolen = await apply(url);
    // A link elsewhere that only mentions the file is accepted, and gives no claim to it.
    const elsewhere = await apply(`https://elsewhere.example/carone/listings/${photo}`);
    const afterwards = await send(attacker, 'patch', 'users/me', { avatarUrl: url });

    expect(refusal(stolen)).toEqual(REFUSED);
    expect(elsewhere.status).toBe(201);
    expect(refusal(afterwards)).toEqual(REFUSED);
  });

  it('refuses another account’s photo as a driver verification document', async () => {
    const url = upload(unique('victim-licence'));
    await publish(victim, 'services', { ...SERVICE, images: [url] });
    await publish(attacker, 'jobs/driver-profile', { licenseTypes: ['HEAVY'], ...LOCATION });

    const submitted = await send(attacker, 'post', 'jobs/verification/submit', {
      licenseImageUrl: url,
      idImageUrl: upload(unique('attacker-id')),
    });

    expect(refusal(submitted)).toEqual(REFUSED);
  });

  // Every URL a client can attach comes from one of these routes. Here the check is the real one, so
  // a route that stopped recording its uploader would have its own file refused.
  describe('the record of who uploaded it', () => {
    const PHOTO = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

    beforeAll(() => {
      jest.mocked(app.get(StoredFilesService).assertCanAttach).mockRestore();
      jest
        .spyOn(app.get(CloudinaryService), 'upload')
        .mockImplementation(async (_file, folder) => {
          const publicId = unique('recorded');
          const secureUrl = upload(publicId, 1, folder.replace('carone/', ''));
          return { secure_url: secureUrl, public_id: `${folder}/${publicId}` } as never;
        });
    });

    const ownerOf = async (url: string) => {
      const publicId = url.slice(url.lastIndexOf('/') + 1, url.lastIndexOf('.'));
      const rows = await getPrisma().storedFile.findMany({ where: { storageKey: { contains: publicId } } });
      return rows.map((row) => row.ownerId);
    };

    const sendPhoto = (token: string, path: string, field: string) =>
      request(app.getHttpServer())
        .post(`/api/${path}`)
        .set('Authorization', `Bearer ${token}`)
        .attach(field, PHOTO, { filename: 'photo.jpg', contentType: 'image/jpeg' });

    const uploadedUrl = async (path = 'uploads'): Promise<string> => {
      const { status, body } = await sendPhoto(attacker, path, 'file');
      expect(status).toBe(201);
      return body.url;
    };

    it.each([
      ['uploads', 'file'],
      ['uploads/chat', 'file'],
      ['uploads/multiple', 'files'],
    ])('is written for a file sent to %s', async (path, field) => {
      const { status, body } = await sendPhoto(attacker, path, field);

      expect(status).toBe(201);
      const [uploaded] = [body].flat();
      expect(await ownerOf(uploaded.url)).toEqual([attackerId]);
    });

    it.each(SECTIONS)(
      'is written for a photo uploaded straight onto one of the $name, and goes with the file',
      async ({ name, payload, removeImagePaths }) => {
        const ad = await publish(attacker, name, await payload([await uploadedUrl()]));
        const added = await sendPhoto(attacker, `uploads/${name}/${ad.id}/images`, 'file');
        expect([added.status, added.body.message]).toEqual([201, undefined]);
        expect(await ownerOf(added.body.url)).toEqual([attackerId]);

        await send(attacker, 'delete', removeImagePaths(ad.id, added.body.id)[0]);

        expect(destroy).toHaveBeenCalledTimes(1);
        expect(await ownerOf(added.body.url)).toEqual([]);
      },
    );

    it('lets the uploader use the file as an avatar, an operator picture, a document and a resume', async () => {
      await publish(attacker, 'jobs/driver-profile', { licenseTypes: ['HEAVY'], ...LOCATION });
      const poster = (await registerUser()).accessToken;
      await publish(poster, 'jobs/employer-profile', { companyName: 'Employer', companySize: 'MEDIUM', ...LOCATION });
      const job = await publish(poster, 'jobs', { ...JOB, title: `Driver wanted ${unique('job')}` });
      const url = await uploadedUrl();

      const asAvatar = await send(attacker, 'patch', 'users/me', { avatarUrl: url });
      await publish(attacker, 'operators', { ...OPERATOR, profileImageUrl: url });
      const asDocument = await send(attacker, 'post', 'jobs/verification/submit', {
        licenseImageUrl: url,
        idImageUrl: await uploadedUrl(),
      });
      const asResume = await send(attacker, 'post', `jobs/${job.id}/apply`, { resumeUrl: url });

      expect([asAvatar.status, asDocument.status, asResume.status]).toEqual([200, 201, 201]);
    });

    it('lets the uploader send a chat upload as a message', async () => {
      const photo = (await sendPhoto(victim, 'uploads', 'file')).body.url;
      const ad = await publish(victim, 'services', { ...SERVICE, images: [photo] });
      const { body: room } = await send(attacker, 'post', 'chat/conversations', {
        entityType: 'CAR_SERVICE',
        entityId: ad.id,
      });

      const sent = await send(attacker, 'post', `chat/conversations/${room.id}/messages`, {
        type: 'IMAGE',
        mediaUrl: await uploadedUrl('uploads/chat'),
      });

      expect([sent.status, sent.body.message]).toEqual([201, undefined]);
    });
  });
});
