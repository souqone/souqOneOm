import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UploadFileStorageService } from '../uploads/upload-file-storage.service';
import { UNTRUSTED_IMAGE_URL_MESSAGE, isTrustedImageUrl } from '../common/utils/image-url.validator';
import { throwFieldValidationError } from '../common/validation/field-error.helper';
import { FILE_REFERENCE_SOURCES } from './file-references';
import { parseStoredFile, type StoredFile } from './stored-file';

const FILE_URL_NOT_ALLOWED_CODE = 'FILE_URL_NOT_ALLOWED';

/**
 * Who may point at an uploaded file, and when it may be deleted. A file belongs to whoever
 * already uses it: another account cannot attach it, and it is deleted only when no row of
 * anyone still points at it.
 */
@Injectable()
export class StoredFilesService {
  private readonly logger = new Logger(StoredFilesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: UploadFileStorageService,
  ) {}

  /**
   * Writes down who uploaded a file. A file we cannot record is removed again, so every new file in
   * storage has an owner.
   */
  async recordUpload<Upload extends { url: string }>(userId: string, upload: Upload): Promise<Upload> {
    const file = parseStoredFile(upload.url);
    if (!file) throw new InternalServerErrorException('فشل رفع الملف');
    try {
      await this.prisma.storedFile.createMany({
        data: [{ storageKey: file.storageKey, ownerId: userId }],
        skipDuplicates: true,
      });
    } catch (err) {
      await this.storage.deleteFile(file.storageKey);
      throw err;
    }
    return upload;
  }

  /** Throws 400 unless every URL is one of our own uploads that this user may use. */
  async assertCanAttach(
    userId: string,
    field: string,
    urls: ReadonlyArray<string | null | undefined>,
  ): Promise<void> {
    const files = urls
      .filter((url) => url !== null && url !== undefined)
      .map((url) => (isTrustedImageUrl(url) ? parseStoredFile(url) : null));
    if (files.length === 0) return;

    const ours = files.filter((file) => file !== null);
    if (ours.length !== files.length) this.rejectUrl(field);
    await this.assertNoOtherOwner(userId, field, ours);
  }

  /** For a field that also takes links to other sites: refuses only another account's upload. */
  async assertNotAnothersFile(userId: string, field: string, url: string): Promise<void> {
    const file = parseStoredFile(url);
    if (file) await this.assertNoOtherOwner(userId, field, [file]);
  }

  private async assertNoOtherOwner(userId: string, field: string, files: StoredFile[]): Promise<void> {
    const owners = await this.findOwners(files);
    const takenByAnother = files.some((file) => {
      const fileOwners = owners.get(file.storageKey);
      return fileOwners !== undefined && fileOwners.size > 0 && !fileOwners.has(userId);
    });
    if (takenByAnother) this.rejectUrl(field);
  }

  /**
   * Deletes the file behind a URL that was just removed, unless a row still points at it.
   * Call it after the removal is committed. It never throws: a file that cannot be checked
   * or deleted stays in storage.
   */
  async deleteIfUnreferenced(url: string): Promise<void> {
    const file = parseStoredFile(url);
    if (!file) return;
    try {
      const owners = await this.findOwners([file]);
      if (owners.has(file.storageKey)) return;
      await this.storage.deleteFile(file.storageKey);
      await this.prisma.storedFile.deleteMany({ where: { storageKey: file.storageKey } });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Kept stored file ${file.storageKey}: ${reason}`);
    }
  }

  /**
   * The accounts whose rows point at each file; a file nobody uses has no entry. A URL we
   * cannot read keeps the file in use but gives its account no claim to it, since anyone can
   * write one in a free-form field.
   */
  private async findOwners(files: StoredFile[]): Promise<Map<string, Set<string>>> {
    const wanted = new Set(files.map((file) => file.storageKey));
    const searchTexts = [...new Set(files.map((file) => file.searchText))];
    const references = await Promise.all(
      FILE_REFERENCE_SOURCES.map((source) => source.find(this.prisma, searchTexts)),
    );

    const owners = new Map<string, Set<string>>();
    for (const { url, ownerId } of references.flat()) {
      if (url === null) continue;
      const stored = parseStoredFile(url);
      const keys = stored
        ? [stored.storageKey]
        : files.filter((file) => url.includes(file.searchText)).map((file) => file.storageKey);
      for (const key of keys.filter((candidate) => wanted.has(candidate))) {
        const fileOwners = owners.get(key) ?? new Set<string>();
        if (stored) fileOwners.add(ownerId);
        owners.set(key, fileOwners);
      }
    }
    return owners;
  }

  private rejectUrl(field: string): never {
    throwFieldValidationError(field, 'INVALID_FORMAT', UNTRUSTED_IMAGE_URL_MESSAGE, FILE_URL_NOT_ALLOWED_CODE);
  }
}
