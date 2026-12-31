import { StoredFilesService } from '../../src/stored-files/stored-files.service';
import { UploadFileStorageService } from '../../src/uploads/upload-file-storage.service';
import type { PrismaService } from '../../src/prisma/prisma.service';
import { createTypedMock } from './mock-factory';

/** For suites about something else: every upload may be attached and nothing is deleted. */
export function mockStoredFiles(): StoredFilesService {
  return createTypedMock<StoredFilesService>({
    assertCanAttach: jest.fn().mockResolvedValue(undefined),
    assertNotAnothersFile: jest.fn().mockResolvedValue(undefined),
    deleteIfUnreferenced: jest.fn().mockResolvedValue(undefined),
  });
}

/**
 * The real service over an in-memory database: `tables` maps a Prisma model to the rows that
 * point at files (empty by default), so a suite can say who still uses one.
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
