import { Module } from '@nestjs/common';
import { UploadsController } from './uploads.controller';
import { UploadsService } from './uploads.service';
import { UploadFileStorageService } from './upload-file-storage.service';
import { UploadImageManagerService } from './upload-image-manager.service';
import { UPLOADS_DIR, UPLOADS_ROOT } from './uploads-dir';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  controllers: [UploadsController],
  providers: [
    UploadsService,
    UploadFileStorageService,
    UploadImageManagerService,
    { provide: UPLOADS_ROOT, useValue: UPLOADS_DIR },
  ],
  exports: [UploadsService],
})
export class UploadsModule {}
