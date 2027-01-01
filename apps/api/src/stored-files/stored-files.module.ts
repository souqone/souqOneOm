import { Module } from '@nestjs/common';
import { CloudinaryModule } from '../cloudinary/cloudinary.module';
import { PrismaModule } from '../prisma/prisma.module';
import { UploadFileStorageService } from '../uploads/upload-file-storage.service';
import { UPLOADS_DIR, UPLOADS_ROOT } from '../uploads/uploads-dir';
import { StoredFilesService } from './stored-files.service';

@Module({
  imports: [CloudinaryModule, PrismaModule],
  providers: [
    StoredFilesService,
    UploadFileStorageService,
    { provide: UPLOADS_ROOT, useValue: UPLOADS_DIR },
  ],
  exports: [StoredFilesService, UploadFileStorageService],
})
export class StoredFilesModule {}
