import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { RedisModule } from '../redis/redis.module';
import { AdminAuditModule } from '../admin-audit/admin-audit.module';
import { AdminUsersModule } from '../admin-users/admin-users.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AdminModerationController } from './admin-moderation.controller';
import { AdminModerationService } from './admin-moderation.service';

@Module({
  imports: [
    PrismaModule,
    RedisModule,
    AdminAuditModule,
    AdminUsersModule,
    NotificationsModule,
  ],
  controllers: [AdminModerationController],
  providers: [AdminModerationService],
  exports: [AdminModerationService],
})
export class AdminModerationModule {}
