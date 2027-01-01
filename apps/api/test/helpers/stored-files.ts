import { parseStoredFile } from '../../src/stored-files/stored-file';
import { StoredFilesService } from '../../src/stored-files/stored-files.service';
import { UploadFileStorageService } from '../../src/uploads/upload-file-storage.service';
import type { PrismaService } from '../../src/prisma/prisma.service';
import { createTypedMock } from './mock-factory';

/** For suites about something else: every upload may be attached and nothing is deleted. */
export function mockStoredFiles(): StoredFilesService {
  return createTypedMock<StoredFilesService>({
    assertCanAttach: jest.fn().mockResolvedValue(undefined),
    assertExternalOrOwnFile: jest.fn().mockResolvedValue(undefined),
    deleteIfUnreferenced: jest.fn().mockResolvedValue(undefined),
    deleteAllUnreferenced: jest.fn().mockResolvedValue(undefined),
  });
}

/**
 * E2E and chain fixtures name files that nobody uploaded. This stands in for the upload: the first
 * account to attach a file is recorded as its uploader, and every check after that is the real one.
 */
export function countFirstAttachAsUpload(files: StoredFilesService): void {
  const attach = files.assertCanAttach.bind(files);
  jest.spyOn(files, 'assertCanAttach').mockImplementation(async (userId, field, urls) => {
    for (const url of urls) {
      if (url && parseStoredFile(url)) await files.recordUpload(userId, { url });
    }
    return attach(userId, field, urls);
  });
}

/**
 * The real service over an in-memory database where every file is recorded for whoever asks:
 * `tables` maps a Prisma model to the rows that point at files (empty by default), so a suite can
 * say which file is still in use.
 */
export function storedFilesOver(
  storage: object,
  tables: Partial<Record<string, unknown[]>> = {},
): StoredFilesService {
  const prisma = new Proxy(
    {},
    {
      get: (_, model: string) => ({
        findMany: () => Promise.resolve(tables[model] ?? []),
        findUnique: () => Promise.resolve({ ownerId: 'uploader' }),
        count: (args: { where: { storageKey: { in: string[] } } }) =>
          Promise.resolve(args.where.storageKey.in.length),
        createMany: () => Promise.resolve({ count: 1 }),
        deleteMany: () => Promise.resolve({ count: 0 }),
      }),
    },
  ) as PrismaService;
  return new StoredFilesService(prisma, storage as UploadFileStorageService);
}

export const unreferencedStoredFilesProvider = {
  provide: StoredFilesService,
  inject: [UploadFileStorageService],
  useFactory: (storage: UploadFileStorageService) => storedFilesOver(storage),
};
