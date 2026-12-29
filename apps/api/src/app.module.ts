import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { BullModule } from '@nestjs/bull';
import { AppController } from './app.controller';
import { CustomThrottlerGuard } from './common/guards/custom-throttler.guard';
import { ClientContractGuard } from './common/guards/client-contract.guard';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';
import { AuthModule } from './auth/auth.module';
import { PhoneAuthModule } from './auth/phone-auth.module';
import { UsersModule } from './users/users.module';
import { ListingsModule } from './listings/listings.module';
import { ChatModule } from './chat/chat.module';
import { FavoritesModule } from './favorites/favorites.module';
import { NotificationsModule } from './notifications/notifications.module';
import { UploadsModule } from './uploads/uploads.module';
import { MailModule } from './mail/mail.module';
import { CloudinaryModule } from './cloudinary/cloudinary.module';
import { CarsModule } from './cars/cars.module';
import { JobsModule } from './jobs/jobs.module';
import { PartsModule } from './parts/parts.module';
import { ServicesModule } from './services/services.module';
import { SearchModule } from './search/search.module';
import { BusesModule } from './buses/buses.module';
import { SimilarModule } from './similar/similar.module';
import { EquipmentModule } from './equipment/equipment.module';
import { OperatorsModule } from './operators/operators.module';
import { ReviewsModule } from './reviews/reviews.module';
import { PaymentsModule } from './payments/payments.module';
import { TransportModule } from './transport/transport.module';
import { ContactModule } from './contact/contact.module';
import { TerminusModule } from '@nestjs/terminus';
import { HttpModule } from '@nestjs/axios';
import { LocationsModule } from './locations/locations.module';
import { ListingNotificationListener } from './common/listeners/listing-notification.listener';
import { AdminAuditModule } from './admin-audit/admin-audit.module';
import { AdminUsersModule } from './admin-users/admin-users.module';
import { VisibilityModule } from './common/visibility.module';
import { WhatsappModule } from './whatsapp/whatsapp.module';
import { BanBlacklistModule } from './ban-blacklist/ban-blacklist.module';
import { UserBlocksModule } from './moderation/user-blocks.module';
import { ModerationModule } from './moderation/moderation.module';
import { ContentSafetyModule } from './moderation/content-safety.module';
import { AdminModerationModule } from './admin-moderation/admin-moderation.module';
import { ShutdownModule } from './common/shutdown/shutdown.module';

@Module({
  imports: [
    UserBlocksModule,
    BanBlacklistModule,
    WhatsappModule,
    VisibilityModule,
    EventEmitterModule.forRoot(),
    ScheduleModule.forRoot(),
    BullModule.forRoot({
      url: process.env.REDIS_URL || 'redis://localhost:6379',
      redis: {
        maxRetriesPerRequest: 3,
        // Never gives up: a queue that stops reconnecting stays dead until the next deploy.
        retryStrategy: (times: number) => Math.min(times * 200, 2000),
      },
    }),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 60 }]),
    TerminusModule,
    HttpModule,
    PrismaModule,
    RedisModule,
    AuthModule,
    PhoneAuthModule,
    UsersModule,
    ListingsModule,
    ChatModule,
    FavoritesModule,
    NotificationsModule,
    UploadsModule,
    MailModule,
    CloudinaryModule,
    CarsModule,
    JobsModule,
    PartsModule,
    ServicesModule,
    SearchModule,
    BusesModule,
    SimilarModule,
    EquipmentModule,
    OperatorsModule,
    ReviewsModule,
    PaymentsModule,
    TransportModule,
    LocationsModule,
    ContactModule,
    AdminAuditModule,
    AdminUsersModule,
    ModerationModule,
    ContentSafetyModule,
    AdminModerationModule,
    ShutdownModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    ListingNotificationListener,
    { provide: APP_GUARD, useClass: CustomThrottlerGuard },
    { provide: APP_GUARD, useClass: ClientContractGuard },
  ],
})
export class AppModule {}
