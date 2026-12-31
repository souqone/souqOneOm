import { Module } from '@nestjs/common';
import { UploadsController } from './uploads.controller';
import { UploadsService } from './uploads.service';
import { UploadImageManagerService } from './upload-image-manager.service';
import { StoredFilesModule } from '../stored-files/stored-files.module';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  imports: [PrismaModule, StoredFilesModule],
  controllers: [UploadsController],
  providers: [UploadsService, UploadImageManagerService],
  exports: [UploadsService],
})
export class UploadsModule {}
