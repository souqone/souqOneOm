import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UploadFileStorageService } from '../uploads/upload-file-storage.service';
import { UNTRUSTED_IMAGE_URL_MESSAGE, isTrustedImageUrl } from '../common/utils/image-url.validator';
import { throwFieldValidationError } from '../common/validation/field-error.helper';
import { FILE_REFERENCE_SOURCES } from './file-references';
import { parseStoredFile, type StoredFile } from './stored-file';

const FILE_URL_NOT_ALLOWED_CODE = 'FILE_URL_NOT_ALLOWED';

/**
 * Who may point at an uploaded file, and when it may be deleted. A file belongs to the account that
 * uploaded it, as `stored_files` records: only that account can attach it, so only its rows can
 * still point at it, and the file is deleted when none of them does.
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

  /** Throws 400 unless every URL is one of this user's own uploads. */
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
    await this.assertOwns(userId, field, ours);
  }

  /** For a field that also takes links to other sites: a file of our own storage must be the user's. */
  async assertExternalOrOwnFile(userId: string, field: string, url: string): Promise<void> {
    const file = parseStoredFile(url);
    if (file) await this.assertOwns(userId, field, [file]);
  }

  private async assertOwns(userId: string, field: string, files: StoredFile[]): Promise<void> {
    const keys = [...new Set(files.map((file) => file.storageKey))];
    const owned = await this.prisma.storedFile.count({
      where: { storageKey: { in: keys }, ownerId: userId },
    });
    if (owned !== keys.length) this.rejectUrl(field);
  }

  /**
   * Deletes the file behind a URL that was just removed, unless its owner still uses it. Call it
   * after the removal is committed. It never throws: a file that has no recorded owner, or cannot
   * be checked or deleted, stays in storage.
   */
  async deleteIfUnreferenced(url: string): Promise<void> {
    const file = parseStoredFile(url);
    if (!file) return;
    try {
      const record = await this.prisma.storedFile.findUnique({ where: { storageKey: file.storageKey } });
      if (!record || (await this.isStillUsed(record.ownerId, file))) return;
      await this.storage.deleteFile(file.storageKey);
      await this.prisma.storedFile.deleteMany({ where: { storageKey: file.storageKey } });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Kept stored file ${file.storageKey}: ${reason}`);
    }
  }

  /** The same for every URL a save dropped. */
  async deleteAllUnreferenced(urls: readonly string[]): Promise<void> {
    await Promise.all(urls.map((url) => this.deleteIfUnreferenced(url)));
  }

  /**
   * The search text is a part of the file's name, so a longer name that starts the same way also
   * holds it: each match is read back to the file it names. A match we cannot read keeps the file.
   */
  private async isStillUsed(ownerId: string, file: StoredFile): Promise<boolean> {
    const matches = await Promise.all(
      FILE_REFERENCE_SOURCES.map((source) => source.findUrls(this.prisma, ownerId, file.searchText)),
    );
    return matches.flat().some((url) => {
      if (url === null) return false;
      const stored = parseStoredFile(url);
      return !stored || stored.storageKey === file.storageKey;
    });
  }

  private rejectUrl(field: string): never {
    throwFieldValidationError(field, 'INVALID_FORMAT', UNTRUSTED_IMAGE_URL_MESSAGE, FILE_URL_NOT_ALLOWED_CODE);
  }
}
