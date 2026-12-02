import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { MailModule } from '../mail/mail.module';
import { UserBlocksController } from './user-blocks.controller';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({
  imports: [NotificationsModule, MailModule],
  controllers: [UserBlocksController, ReportsController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ModerationModule {}
