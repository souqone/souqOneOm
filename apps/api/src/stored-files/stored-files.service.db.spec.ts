import { execSync } from 'child_process';
import * as path from 'path';
import { BadRequestException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UploadFileStorageService } from '../uploads/upload-file-storage.service';
import { createTypedMock } from '../../test/helpers/mock-factory';
import { requireLocalDb } from '../test-support/real-services';
import { FILE_REFERENCE_SOURCES } from './file-references';
import { parseStoredFile } from './stored-file';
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
    'OperatorListing.certifications': async (fileUrl) => {
      await prisma.operatorListing.deleteMany({ where: { userId: 'owner' } });
      return prisma.operatorListing.create({
        data: { ...(await adFields()), userId: 'owner', operatorType: 'OPERATOR', certifications: ['ISO', fileUrl] },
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

  const keyOf = (fileUrl: string) => parseStoredFile(fileUrl)!.storageKey;

  /** What an upload by this account writes. */
  const uploaded = (ownerId: string, fileUrl: string) =>
    files.recordUpload(ownerId, { url: fileUrl });

  const recorded = (fileUrl: string) => prisma.storedFile.count({ where: { storageKey: keyOf(fileUrl) } });

  it('has a holder for every column the service reads', () => {
    expect(Object.keys(HOLDERS).sort()).toEqual(FILE_REFERENCE_SOURCES.map((source) => source.field).sort());
  });

  it.each(Object.keys(HOLDERS))('%s keeps the file and reserves it for its owner', async (field) => {
    const name = field.replace('.', '-');
    await uploaded('owner', url(name));
    await HOLDERS[field](url(name));

    await files.deleteIfUnreferenced(url(name, ''));

    expect(deleteFile).not.toHaveBeenCalled();
    await expect(files.assertCanAttach('other', 'images', [url(name)])).rejects.toThrow(BadRequestException);
    await expect(files.assertCanAttach('owner', 'images', [url(name), url(name, '')])).resolves.toBeUndefined();
  });

  it('deletes a file its owner no longer uses, whatever way its URL is written', async () => {
    await uploaded('owner', url('lonely'));

    await files.deleteIfUnreferenced(url('lonely', 'w_96,f_auto,q_auto/v7/'));

    expect(deleteFile.mock.calls).toEqual([['image:carone/listings/lonely']]);
    expect(await recorded(url('lonely'))).toBe(0);
  });

  it('does not take a longer name that starts the same way for the same file', async () => {
    await uploaded('owner', url('photo1'));
    await uploaded('owner', url('photo10'));
    await HOLDERS['ListingImage.url'](url('photo10'));

    await files.deleteIfUnreferenced(url('photo1'));

    expect(deleteFile.mock.calls).toEqual([['image:carone/listings/photo1']]);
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

  it('refuses a file of our storage that has no recorded owner, and leaves it there', async () => {
    const unknown = url('unrecorded');

    await expect(files.assertCanAttach('owner', 'images', [unknown])).rejects.toThrow(BadRequestException);
    await expect(files.assertExternalOrOwnFile('owner', 'resumeUrl', unknown)).rejects.toThrow(
      BadRequestException,
    );
    await files.deleteIfUnreferenced(unknown);

    expect(deleteFile).not.toHaveBeenCalled();
  });

  it('keeps a file its owner names by a link it cannot read', async () => {
    await uploaded('owner', url('quoted'));
    await HOLDERS['JobApplication.resumeUrl']('https://elsewhere.example/carone/listings/quoted');

    await files.deleteIfUnreferenced(url('quoted'));

    expect(deleteFile).not.toHaveBeenCalled();
  });

  it('takes a link to another site, or the user’s own file, where a field allows links', async () => {
    await uploaded('owner', url('cv'));

    await expect(
      files.assertExternalOrOwnFile('owner', 'resumeUrl', 'https://elsewhere.example/cv.pdf'),
    ).resolves.toBeUndefined();
    await expect(files.assertExternalOrOwnFile('owner', 'resumeUrl', url('cv'))).resolves.toBeUndefined();
    await expect(files.assertExternalOrOwnFile('other', 'resumeUrl', url('cv'))).rejects.toThrow(
      BadRequestException,
    );
  });

  it('keeps the file when the check itself fails', async () => {
    const broken = new StoredFilesService(
      createTypedMock<PrismaService>({
        storedFile: { findUnique: jest.fn().mockRejectedValue(new Error('down')) },
      }),
      createTypedMock<UploadFileStorageService>({ deleteFile }),
    );

    await expect(broken.deleteIfUnreferenced(url('unchecked'))).resolves.toBeUndefined();

    expect(deleteFile).not.toHaveBeenCalled();
  });
});
