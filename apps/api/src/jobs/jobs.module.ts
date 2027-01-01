import { Module } from '@nestjs/common';
import { JobsController } from './jobs.controller';
import { JobsService } from './jobs.service';
import { JobExpiryService } from './job-expiry.service';
import { DriverProfileService } from './driver-profile.service';
import { EmployerProfileService } from './employer-profile.service';
import { DriverVerificationService } from './driver-verification.service';
import { AdminJobsService } from './admin-jobs.service';
import { AdminJobsController } from './admin-jobs.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { RedisModule } from '../redis/redis.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SearchModule } from '../search/search.module';

import { LocationsModule } from '../locations/locations.module';
import { StoredFilesModule } from '../stored-files/stored-files.module';

@Module({
  imports: [LocationsModule, PrismaModule, RedisModule, NotificationsModule, SearchModule, StoredFilesModule],
  controllers: [JobsController, AdminJobsController],
  providers: [JobsService, JobExpiryService, DriverProfileService, EmployerProfileService, DriverVerificationService, AdminJobsService],
})
export class JobsModule {}
