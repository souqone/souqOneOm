import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { LocationsModule } from '../locations/locations.module';
import { OperatorsService } from './operators.service';
import { OperatorLiveModule } from './operator-live.module';
import { OperatorViewCounterService } from './operator-view-counter.service';
import { OperatorsController } from './operators.controller';
import { AdminOperatorsController } from './admin-operators.controller';
import { StoredFilesModule } from '../stored-files/stored-files.module';

@Module({
  imports: [LocationsModule, PrismaModule, NotificationsModule, OperatorLiveModule, StoredFilesModule],
  controllers: [OperatorsController, AdminOperatorsController],
  providers: [OperatorsService, OperatorViewCounterService],
  exports: [OperatorsService, OperatorViewCounterService],
})
export class OperatorsModule {}
