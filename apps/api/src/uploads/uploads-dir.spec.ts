import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createTypedMock } from '../../test/helpers/mock-factory';
import { partialEntity } from '../../test/helpers/dto-builders';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { UploadFileStorageService } from './upload-file-storage.service';

describe('UPLOADS_DIR', () => {
  const originalCwd = process.cwd();
  const originalCloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const tempDirs: string[] = [];

  afterEach(() => {
    process.chdir(originalCwd);
    if (originalCloudName === undefined) {
      delete process.env.CLOUDINARY_CLOUD_NAME;
    } else {
      process.env.CLOUDINARY_CLOUD_NAME = originalCloudName;
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
    jest.resetModules();
  });

  it('resolves to apps/api/uploads and does not depend on process.cwd()', () => {
    const expected = path.resolve(__dirname, '..', '..', 'uploads');

    const loadedFromApi = jest.requireActual<{ UPLOADS_DIR: string }>('./uploads-dir');
    expect(loadedFromApi.UPLOADS_DIR).toBe(expected);

    process.chdir(path.resolve(__dirname, '..', '..', '..', '..'));
    jest.resetModules();
    const loadedFromRepoRoot = jest.requireActual<{ UPLOADS_DIR: string }>('./uploads-dir');
    expect(loadedFromRepoRoot.UPLOADS_DIR).toBe(expected);
  });

  it('writes uploaded files under the injected UPLOADS_ROOT and not process.cwd()', async () => {
    delete process.env.CLOUDINARY_CLOUD_NAME;
    const injectedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'souqone-root-'));
    const otherCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'souqone-cwd-'));
    tempDirs.push(injectedRoot, otherCwd);

    process.chdir(otherCwd);
    const cloudinaryMock = createTypedMock<CloudinaryService>({});
    const storage = new UploadFileStorageService(cloudinaryMock, injectedRoot);
    const file = partialEntity<Express.Multer.File>({
      originalname: 'photo.jpg',
      mimetype: 'image/jpeg',
      size: 4,
      buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    });

    const result = await storage.uploadFile(file);

    expect(fs.existsSync(path.join(injectedRoot, result.key))).toBe(true);
    expect(fs.existsSync(path.join(otherCwd, result.key))).toBe(false);
    expect(fs.existsSync(path.join(otherCwd, 'uploads', result.key))).toBe(false);
  });
});
