import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { RedisModule } from '../redis/redis.module';
import { UploadsModule } from '../uploads/uploads.module';
import { EquipmentListingsService } from './equipment-listings.service';
import { EquipmentViewCounterService } from './equipment-view-counter.service';
import { EquipmentController } from './equipment.controller';

import { LocationsModule } from '../locations/locations.module';
import { StoredFilesModule } from '../stored-files/stored-files.module';

@Module({
  imports: [LocationsModule, PrismaModule, RedisModule, UploadsModule, StoredFilesModule],
  controllers: [EquipmentController],
  providers: [EquipmentListingsService, EquipmentViewCounterService],
  exports: [EquipmentListingsService, EquipmentViewCounterService],
})
export class EquipmentModule {}

