import { createTypedMock } from '../../test/helpers/mock-factory';
import type { PrismaService } from '../prisma/prisma.service';
import type { UploadFileStorageService } from '../uploads/upload-file-storage.service';
import { StoredFilesService } from './stored-files.service';

describe('StoredFilesService.recordUpload', () => {
  it('removes the file again when its owner cannot be written down', async () => {
    const deleteFile = jest.fn().mockResolvedValue(undefined);
    const prisma = createTypedMock<PrismaService>({
      storedFile: { createMany: jest.fn().mockRejectedValue(new Error('database is away')) },
    });
    const service = new StoredFilesService(prisma, createTypedMock<UploadFileStorageService>({ deleteFile }));

    await expect(service.recordUpload('user-1', { url: '/uploads/photo.jpg' })).rejects.toThrow(
      'database is away',
    );
    expect(deleteFile).toHaveBeenCalledWith('photo.jpg');
  });
});
