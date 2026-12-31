import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import { AppModule } from '../app.module';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { RedisModule } from '../redis/redis.module';
import { RedisService } from '../redis/redis.service';
import { ContentSafetyModule } from './content-safety.module';
import { UserBlocksModule } from './user-blocks.module';
import { ContentFilterService } from './content-filter.service';
import { TermsAcceptedGuard } from './terms-accepted.guard';
import { ChatService } from '../chat/chat.service';
import { ReviewsService } from '../reviews/reviews.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ListingsService } from '../listings/listings.service';
import { ListingsRepository } from '../listings/listings.repository';
import { BusesService } from '../buses/buses.service';
import { EquipmentListingsService } from '../equipment/equipment-listings.service';
import { EquipmentViewCounterService } from '../equipment/equipment-view-counter.service';
import { OperatorsService } from '../operators/operators.service';
import { OperatorLiveService } from '../operators/operator-live.service';
import { OperatorViewCounterService } from '../operators/operator-view-counter.service';
import { PartsService } from '../parts/parts.service';
import { PartMakesNormalizer } from '../parts/part-makes.normalizer';
import { ServicesService } from '../services/services.service';
import { UsersService } from '../users/users.service';
import { AuthService } from '../auth/auth.service';
import { AuthTokenService } from '../auth/auth-token.service';
import { AuthAuditService } from '../auth/auth-audit.service';
import { OtpService } from '../auth/otp.service';
import { AccessTokenGate } from '../auth/access-token-gate.service';
import { AccountStatusService } from '../auth/account-status.service';
import { BanBlacklistService } from '../ban-blacklist/ban-blacklist.service';
import { OwnerContentVisibilityService } from '../common/services/owner-content-visibility.service';
import { GeoService } from '../locations/geo.service';
import { SellerContactGate } from '../common/services/seller-contact-gate.service';
import { ActiveListingsLimitService } from '../common/services/active-listings-limit.service';
import { MailService } from '../mail/mail.service';
import { ExpoPushService } from '../notifications/expo-push.service';
import { PushService } from '../notifications/push.service';
import { StoredFilesService } from '../stored-files/stored-files.service';
import { mockStoredFiles } from '../../test/helpers/stored-files';

describe('M-333 FIX-6: ContentFilterService & TermsAcceptedGuard real DI wiring', () => {
  it('AppModule imports @Global() ContentSafetyModule and real Nest DI injects DEFINED ContentFilterService into every consumer + PrismaService into TermsAcceptedGuard', async () => {
    // 1. Verify AppModule itself imports ContentSafetyModule
    const appImports = (Reflect.getMetadata('imports', AppModule) ?? []) as unknown[];
    expect(appImports).toContain(ContentSafetyModule);

    // 2. Boot a real NestJS DI container importing PrismaModule + ContentSafetyModule
    // (NOT mocking ContentFilterService or TermsAcceptedGuard)
    const moduleRef = await Test.createTestingModule({
      imports: [EventEmitterModule.forRoot(), PrismaModule, RedisModule, UserBlocksModule, ContentSafetyModule],
      providers: [
        { provide: StoredFilesService, useValue: mockStoredFiles() },
        ChatService,
        ReviewsService,
        ListingsService,
        BusesService,
        EquipmentListingsService,
        OperatorsService,
        OperatorLiveService,
        PartsService,
        PartMakesNormalizer,
        ServicesService,
        UsersService,
        AuthService,
        // Infrastructure stubs only
        { provide: RedisService, useValue: { isReady: () => false } },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
        { provide: NotificationsService, useValue: { create: jest.fn() } },
        { provide: GeoService, useValue: {} },
        { provide: ListingsRepository, useValue: {} },
        { provide: SellerContactGate, useValue: {} },
        { provide: ActiveListingsLimitService, useValue: {} },
        { provide: EquipmentViewCounterService, useValue: {} },
        { provide: OperatorViewCounterService, useValue: {} },
        { provide: PushService, useValue: {} },
        { provide: ExpoPushService, useValue: {} },
        { provide: AuthTokenService, useValue: {} },
        { provide: AuthAuditService, useValue: {} },
        { provide: OtpService, useValue: {} },
        { provide: AccessTokenGate, useValue: {} },
        { provide: AccountStatusService, useValue: {} },
        { provide: BanBlacklistService, useValue: {} },
        { provide: OwnerContentVisibilityService, useValue: {} },
        { provide: MailService, useValue: {} },
      ],
    })
      .overrideProvider(PrismaService)
      .useValue({ __stubPrisma: true })
      .overrideProvider(RedisService)
      .useValue({ isReady: () => false })
      .overrideProvider(ExpoPushService)
      .useValue({ sendToUser: jest.fn() })
      .overrideProvider(MailService)
      .useValue({})
      .compile();

    const consumers: Array<{ name: string; instance: unknown }> = [
      { name: 'ChatService', instance: moduleRef.get(ChatService) },
      { name: 'ReviewsService', instance: moduleRef.get(ReviewsService) },
      { name: 'ListingsService', instance: moduleRef.get(ListingsService) },
      { name: 'BusesService', instance: moduleRef.get(BusesService) },
      { name: 'EquipmentListingsService', instance: moduleRef.get(EquipmentListingsService) },
      { name: 'OperatorsService', instance: moduleRef.get(OperatorsService) },
      { name: 'PartsService', instance: moduleRef.get(PartsService) },
      { name: 'ServicesService', instance: moduleRef.get(ServicesService) },
      { name: 'UsersService', instance: moduleRef.get(UsersService) },
      { name: 'AuthService', instance: moduleRef.get(AuthService) },
    ];

    for (const { name, instance } of consumers) {
      const injected = (instance as { contentFilter?: ContentFilterService }).contentFilter;
      if (!(injected instanceof ContentFilterService)) {
        throw new Error(`${name} did NOT receive ContentFilterService (got ${String(injected)})`);
      }
      expect(injected).toBeInstanceOf(ContentFilterService);
    }

    const termsGuard = moduleRef.get(TermsAcceptedGuard);
    expect(termsGuard).toBeInstanceOf(TermsAcceptedGuard);
    expect((termsGuard as unknown as { prisma?: unknown }).prisma).toBeDefined();

    await moduleRef.close();
  });
});
