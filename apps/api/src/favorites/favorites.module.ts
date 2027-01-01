import { Module } from '@nestjs/common';
import { FavoritesController } from './favorites.controller';
import { FavoritesService } from './favorites.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { OperatorLiveModule } from '../operators/operator-live.module';

@Module({
  imports: [NotificationsModule, OperatorLiveModule],
  controllers: [FavoritesController],
  providers: [FavoritesService],
  exports: [FavoritesService],
})
export class FavoritesModule {}
