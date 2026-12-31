import { execSync } from 'child_process';
import * as path from 'path';
import { BadRequestException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UploadFileStorageService } from '../uploads/upload-file-storage.service';
import { createTypedMock } from '../../test/helpers/mock-factory';
import { requireLocalDb } from '../test-support/real-services';
import { backfillStoredFiles } from './backfill-stored-files';
import { FILE_REFERENCE_SOURCES } from './file-references';
import { StoredFilesService } from './stored-files.service';

const TEST_DB_NAME = 'stored_files_test_db';

function getLocalDbUrls() {
  const rawUrl = process.env.DATABASE_URL;
  if (!rawUrl) return null;
  const parsed = new URL(rawUrl);
  if (parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') return null;
  const base = new URL(parsed.toString());
  base.pathname = '/postgres';
  parsed.pathname = `/${TEST_DB_NAME}`;
  return { baseUrl: base.toString(), testDbUrl: parsed.toString() };
}

const dbConfig = requireLocalDb(getLocalDbUrls(), 'stored-files.service.db.spec.ts');

const url = (name: string, version = 'v1/') =>
  `https://res.cloudinary.com/demo/image/upload/${version}carone/listings/${name}.jpg`;

describe('StoredFilesService over a real PostgreSQL', () => {
  const originalEnv = { ...process.env };
  let prisma: PrismaClient;
  let deleteFile: jest.Mock;
  let files: StoredFilesService;
  let governorateId: number;
  let wilayaId: number;

  beforeAll(async () => {
    const bootstrap = new PrismaClient({ datasources: { db: { url: dbConfig.baseUrl } } });
    await bootstrap.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${TEST_DB_NAME}" WITH (FORCE);`);
    await bootstrap.$executeRawUnsafe(`CREATE DATABASE "${TEST_DB_NAME}";`);
    await bootstrap.$disconnect();
    execSync('npx prisma db push --skip-generate --accept-data-loss', {
      cwd: path.resolve(__dirname, '..', '..'),
      env: { ...process.env, DATABASE_URL: dbConfig.testDbUrl },
      stdio: 'pipe',
    });
    process.env.CLOUDINARY_CLOUD_NAME = 'demo';
    prisma = new PrismaClient({ datasources: { db: { url: dbConfig.testDbUrl } } });

    const governorate = await prisma.governorate.create({ data: { nameAr: 'مسقط', nameEn: 'Muscat' } });
    governorateId = governorate.id;
    wilayaId = (await prisma.wilaya.create({ data: { nameAr: 'السيب', nameEn: 'Seeb', governorateId } })).id;
    for (const id of ['owner', 'other']) {
      await prisma.user.create({ data: { id, username: id, displayName: id, email: `${id}@example.com` } });
    }
  });

  beforeEach(() => {
    deleteFile = jest.fn().mockResolvedValue(undefined);
    files = new StoredFilesService(
      prisma as PrismaService,
      createTypedMock<UploadFileStorageService>({ deleteFile }),
    );
  });

  afterAll(async () => {
    process.env = originalEnv;
    await prisma?.$disconnect();
  });

  /** One row per column that can hold a file, each owned by `owner`. */
  const HOLDERS: Record<string, (fileUrl: string) => Promise<unknown>> = {
    'ListingImage.url': async (fileUrl) =>
      prisma.listing.create({
        data: {
          ...(await adFields()),
          sellerId: 'owner',
          make: 'Toyota',
          model: 'Camry',
          year: 2022,
          price: 8500,
          images: { create: { url: fileUrl } },
        },
      }),
    'BusListingImage.url': async (fileUrl) =>
      prisma.busListing.create({
        data: {
          ...(await adFields()),
          userId: 'owner',
          busType: 'COASTER',
          make: 'Toyota',
          model: 'Coaster',
          year: 2022,
          capacity: 30,
          images: { create: { url: fileUrl } },
        },
      }),
    'EquipmentListingImage.url': async (fileUrl) =>
      prisma.equipmentListing.create({
        data: {
          ...(await adFields()),
          userId: 'owner',
          equipmentType: 'EXCAVATOR',
          images: { create: { url: fileUrl } },
        },
      }),
    'SparePartImage.url': async (fileUrl) =>
      prisma.sparePart.create({
        data: {
          ...(await adFields()),
          sellerId: 'owner',
          partCategory: 'BRAKES',
          condition: 'NEW',
          price: 45,
          images: { create: { url: fileUrl } },
        },
      }),
    'CarServiceImage.url': async (fileUrl) =>
      prisma.carService.create({
        data: {
          ...(await adFields()),
          userId: 'owner',
          serviceType: 'MAINTENANCE',
          providerName: 'Garage',
          providerType: 'WORKSHOP',
          images: { create: { url: fileUrl } },
        },
      }),
    'OperatorListing.profileImageUrl': async (fileUrl) => {
      await prisma.operatorListing.deleteMany({ where: { userId: 'owner' } });
      return prisma.operatorListing.create({
        data: { ...(await adFields()), userId: 'owner', operatorType: 'OPERATOR', profileImageUrl: fileUrl },
      });
    },
    'User.avatarUrl': (fileUrl) => prisma.user.update({ where: { id: 'owner' }, data: { avatarUrl: fileUrl } }),
    'Message.mediaUrl': async (fileUrl) =>
      prisma.conversation.create({
        data: {
          entityType: 'LISTING',
          entityId: 'ad',
          messages: { create: { senderId: 'owner', content: '', type: 'IMAGE', mediaUrl: fileUrl } },
        },
      }),
    'DriverVerification.licenseImageUrl': (fileUrl) => verification({ licenseImageUrl: fileUrl }),
    'DriverVerification.licenseBackImageUrl': (fileUrl) => verification({ licenseBackImageUrl: fileUrl }),
    'DriverVerification.idImageUrl': (fileUrl) => verification({ idImageUrl: fileUrl }),
    'DriverVerification.idBackImageUrl': (fileUrl) => verification({ idBackImageUrl: fileUrl }),
    'JobApplication.resumeUrl': async (fileUrl) => {
      const employer = await prisma.user.findUniqueOrThrow({ where: { id: 'other' } });
      const job = await prisma.driverJob.create({
        data: {
          ...(await adFields()),
          userId: employer.id,
          jobType: 'OFFERING',
          employmentType: 'FULL_TIME',
        },
      });
      return prisma.jobApplication.create({ data: { jobId: job.id, applicantId: 'owner', resumeUrl: fileUrl } });
    },
  };

  let adNumber = 0;
  async function adFields() {
    adNumber += 1;
    return {
      title: `Ad ${adNumber}`,
      slug: `ad-${adNumber}`,
      description: 'An ad used to hold a file',
      governorateId,
      wilayaId,
    };
  }

  async function verification(column: Partial<Prisma.DriverVerificationUncheckedCreateInput>) {
    const profile = await prisma.driverProfile.upsert({
      where: { userId: 'owner' },
      update: {},
      create: { userId: 'owner', licenseTypes: ['HEAVY'], governorateId, wilayaId },
    });
    return prisma.driverVerification.create({
      data: { licenseImageUrl: 'none', idImageUrl: 'none', ...column, driverProfileId: profile.id },
    });
  }

  it('has a holder for every column the service reads', () => {
    expect(Object.keys(HOLDERS).sort()).toEqual(FILE_REFERENCE_SOURCES.map((source) => source.field).sort());
  });

  it.each(Object.keys(HOLDERS))('%s keeps the file and reserves it for its owner', async (field) => {
    const name = field.replace('.', '-');
    await HOLDERS[field](url(name));

    await files.deleteIfUnreferenced(url(name, ''));

    expect(deleteFile).not.toHaveBeenCalled();
    await expect(files.assertCanAttach('other', 'images', [url(name)])).rejects.toThrow(BadRequestException);
    await expect(files.assertCanAttach('owner', 'images', [url(name)])).resolves.toBeUndefined();
  });

  it('deletes a file that no row points at, whatever way its URL is written', async () => {
    await files.deleteIfUnreferenced(url('lonely', 'w_96,f_auto,q_auto/v7/'));

    expect(deleteFile.mock.calls).toEqual([['image:carone/listings/lonely']]);
  });

  it('does not take a longer name that starts the same way for the same file', async () => {
    await HOLDERS['ListingImage.url'](url('photo10'));

    await files.deleteIfUnreferenced(url('photo1'));

    expect(deleteFile.mock.calls).toEqual([['image:carone/listings/photo1']]);
    await expect(files.assertCanAttach('other', 'images', [url('photo1')])).resolves.toBeUndefined();
  });

  it.each([
    'https://res.cloudinary.com/someone-else/image/upload/v1/carone/listings/a.jpg',
    'https://res.cloudinary.com/demo/image/fetch/https://elsewhere.example/a.jpg',
    'https://elsewhere.example/uploads/a.jpg',
    '/uploads/../secrets',
    'not a url',
  ])('refuses %s and never deletes through it', async (foreign) => {
    await expect(files.assertCanAttach('owner', 'images', [foreign])).rejects.toThrow(BadRequestException);

    await files.deleteIfUnreferenced(foreign);

    expect(deleteFile).not.toHaveBeenCalled();
  });

  it('keeps a file named by a link it cannot read, without giving that account a claim', async () => {
    await HOLDERS['JobApplication.resumeUrl']('https://elsewhere.example/carone/listings/quoted');

    await files.deleteIfUnreferenced(url('quoted'));

    expect(deleteFile).not.toHaveBeenCalled();
    await expect(files.assertCanAttach('other', 'images', [url('quoted')])).resolves.toBeUndefined();
  });

  it('takes a link to another site where a field allows one', async () => {
    await expect(
      files.assertNotAnothersFile('other', 'resumeUrl', 'https://elsewhere.example/cv.pdf'),
    ).resolves.toBeUndefined();
  });

  it('keeps the file when the check itself fails', async () => {
    const broken = new StoredFilesService(
      createTypedMock<PrismaService>({ listingImage: { findMany: jest.fn().mockRejectedValue(new Error('down')) } }),
      createTypedMock<UploadFileStorageService>({ deleteFile }),
    );

    await expect(broken.deleteIfUnreferenced(url('unchecked'))).resolves.toBeUndefined();

    expect(deleteFile).not.toHaveBeenCalled();
  });

  describe('backfillStoredFiles', () => {
    const key = (name: string) => `image:carone/listings/${name}`;

    const usedBy = (userId: string, fileUrl: string) =>
      prisma.user.update({ where: { id: userId }, data: { avatarUrl: fileUrl } });

    beforeEach(async () => {
      await prisma.$executeRawUnsafe(
        'TRUNCATE stored_files, listing_images, bus_listing_images, equipment_listing_images, spare_part_images, car_service_images, operator_listings, messages, driver_verifications, job_applications CASCADE',
      );
      await prisma.user.updateMany({ data: { avatarUrl: null } });
    });

    const stored = async () =>
      (await prisma.storedFile.findMany({ orderBy: { storageKey: 'asc' } })).map((row) => [
        row.storageKey,
        row.ownerId,
      ]);

    it('writes nothing without apply, then writes each file under the account that uses it', async () => {
      await usedBy('owner', url('mine'));
      await usedBy('other', url('theirs'));

      expect(await backfillStoredFiles(prisma, { apply: false })).toMatchObject({
        referenced: 2,
        missing: 2,
        written: 0,
      });
      expect(await stored()).toEqual([]);

      expect(await backfillStoredFiles(prisma, { apply: true })).toMatchObject({ written: 2 });
      expect(await stored()).toEqual([
        [key('mine'), 'owner'],
        [key('theirs'), 'other'],
      ]);
      expect(await backfillStoredFiles(prisma, { apply: true })).toMatchObject({
        matching: 2,
        missing: 0,
        written: 0,
      });
    });

    it('counts a file one account uses in two places once, under that account', async () => {
      await HOLDERS['User.avatarUrl'](url('twice'));
      await HOLDERS['OperatorListing.profileImageUrl'](url('twice', ''));

      const report = await backfillStoredFiles(prisma, { apply: true });

      expect(report).toMatchObject({ referenced: 1, written: 1, shared: [] });
      expect(await stored()).toEqual([[key('twice'), 'owner']]);
    });

    it('leaves a URL outside our storage out', async () => {
      await usedBy('owner', 'https://lh3.googleusercontent.com/a/photo.jpg');

      expect(await backfillStoredFiles(prisma, { apply: true })).toMatchObject({ referenced: 0, written: 0 });
    });

    it('reports a file two accounts use and gives it to neither', async () => {
      await usedBy('owner', url('both'));
      await usedBy('other', url('both', ''));

      const report = await backfillStoredFiles(prisma, { apply: true });

      expect(report.shared).toEqual([{ storageKey: key('both'), userIds: ['other', 'owner'] }]);
      expect(await stored()).toEqual([]);
    });

    it('reports a record whose account does not use the file', async () => {
      await prisma.storedFile.create({ data: { storageKey: key('moved'), ownerId: 'other' } });
      await usedBy('owner', url('moved'));

      const report = await backfillStoredFiles(prisma, { apply: true });

      expect(report.conflicting).toEqual([
        { storageKey: key('moved'), recordedOwnerId: 'other', userIds: ['owner'] },
      ]);
      expect(await stored()).toEqual([[key('moved'), 'other']]);
    });
  });
});
