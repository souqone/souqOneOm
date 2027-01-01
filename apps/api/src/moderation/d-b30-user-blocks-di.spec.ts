import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AppModule } from '../app.module';
import { UserBlocksModule } from './user-blocks.module';
import { UserBlocksService } from './user-blocks.service';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { ChatService } from '../chat/chat.service';
import { ContactService } from '../contact/contact.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ReviewsService } from '../reviews/reviews.service';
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
import { GeoService } from '../locations/geo.service';
import { SellerContactGate } from '../common/services/seller-contact-gate.service';
import { ActiveListingsLimitService } from '../common/services/active-listings-limit.service';
import { PushService } from '../notifications/push.service';
import { ExpoPushService } from '../notifications/expo-push.service';
import { AuthTokenService } from '../auth/auth-token.service';
import { AccessTokenGate } from '../auth/access-token-gate.service';
import { AuthService } from '../auth/auth.service';
import { OwnerContentVisibilityService } from '../common/services/owner-content-visibility.service';
import { MailService } from '../mail/mail.service';
import { ReportsService, REPORT_REASON_AR, REPORT_TARGET_TYPE_AR } from './reports.service';
import { ReportReason, ReportTargetType } from '@prisma/client';
import { StoredFilesService } from '../stored-files/stored-files.service';
import { mockStoredFiles } from '../../test/helpers/stored-files';

describe('M-331 FIX-4, FIX-5 & NOTE-1: UserBlocksService real DI wiring, Arabic labels & digest dedup', () => {
  it('FIX-4: AppModule imports @Global() UserBlocksModule and real Nest DI injects a DEFINED UserBlocksService into every consumer service', async () => {
    // 1. Verify AppModule itself imports UserBlocksModule
    const appImports = (Reflect.getMetadata('imports', AppModule) ?? []) as unknown[];
    expect(appImports).toContain(UserBlocksModule);

    // 2. Boot a real NestJS DI container importing PrismaModule + UserBlocksModule (NOT a mock of UserBlocksService)
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule, UserBlocksModule],
      providers: [
        { provide: StoredFilesService, useValue: mockStoredFiles() },
        ChatService,
        ContactService,
        NotificationsService,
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
        // Infrastructure stubs only (UserBlocksService itself is the REAL provider from UserBlocksModule)
        { provide: PrismaService, useValue: {} },
        { provide: RedisService, useValue: { isReady: () => false } },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
        { provide: GeoService, useValue: {} },
        { provide: ListingsRepository, useValue: {} },
        { provide: SellerContactGate, useValue: {} },
        { provide: ActiveListingsLimitService, useValue: {} },
        { provide: EquipmentViewCounterService, useValue: {} },
        { provide: OperatorViewCounterService, useValue: {} },
        { provide: PushService, useValue: {} },
        { provide: ExpoPushService, useValue: {} },
        { provide: AuthTokenService, useValue: {} },
        { provide: AccessTokenGate, useValue: {} },
        { provide: AuthService, useValue: {} },
        { provide: OwnerContentVisibilityService, useValue: {} },
        { provide: MailService, useValue: {} },
      ],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .compile();

    const consumers: Array<{ name: string; instance: unknown }> = [
      { name: 'ChatService', instance: moduleRef.get(ChatService) },
      { name: 'ContactService', instance: moduleRef.get(ContactService) },
      { name: 'NotificationsService', instance: moduleRef.get(NotificationsService) },
      { name: 'ReviewsService', instance: moduleRef.get(ReviewsService) },
      { name: 'ListingsService', instance: moduleRef.get(ListingsService) },
      { name: 'BusesService', instance: moduleRef.get(BusesService) },
      { name: 'EquipmentListingsService', instance: moduleRef.get(EquipmentListingsService) },
      { name: 'OperatorsService', instance: moduleRef.get(OperatorsService) },
      { name: 'PartsService', instance: moduleRef.get(PartsService) },
      { name: 'ServicesService', instance: moduleRef.get(ServicesService) },
      { name: 'UsersService', instance: moduleRef.get(UsersService) },
    ];

    for (const { instance } of consumers) {
      const injected = (instance as { userBlocks?: UserBlocksService }).userBlocks;
      expect(injected).toBeInstanceOf(UserBlocksService);
    }

    await moduleRef.close();
  });

  it('FIX-5: admin notification uses Arabic labels (no raw enum names in body)', async () => {
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const prismaMock = {
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'admin-1' }]) },
      report: { count: jest.fn().mockResolvedValue(1) },
      notification: { createMany },
    };
    const svc = new ReportsService(
      prismaMock as never,
      { isReady: () => false } as never,
      { sendToUser: jest.fn().mockResolvedValue(undefined) } as never,
    );

    await svc.notifyAdminsOfNewReport('rep-1', ReportTargetType.LISTING, ReportReason.SCAM);

    const body = createMany.mock.calls[0][0].data[0].body as string;
    expect(body).toContain(REPORT_TARGET_TYPE_AR[ReportTargetType.LISTING]);
    expect(body).toContain(REPORT_REASON_AR[ReportReason.SCAM]);
    expect(body).not.toContain('LISTING');
    expect(body).not.toContain('SCAM');
  });

  it('NOTE-1: hourly digest sends once when new OPEN reports exist and skips when no new OPEN reports arrived since lastDigestAt', async () => {
    const store = new Map<string, string>();
    const redisMock = {
      isReady: () => true,
      setNX: jest.fn().mockResolvedValue(true),
      get: jest.fn(async (k: string) => store.get(k) ?? null),
      set: jest.fn(async (k: string, v: string) => {
        store.set(k, v);
      }),
    };
    const sendEmail = jest.fn().mockResolvedValue(undefined);
    const prismaMock = {
      report: {
        count: jest
          .fn()
          .mockResolvedValueOnce(3) // 1st run: total openCount = 3 (no lastDigestAt yet -> sends)
          .mockResolvedValueOnce(3) // 2nd run: total openCount = 3
          .mockResolvedValueOnce(0), // 2nd run: newSinceLast = 0 -> skips!
      },
    };

    const svc = new ReportsService(
      prismaMock as never,
      redisMock as never,
      { sendToUser: jest.fn() } as never,
      { sendModerationDigestEmail: sendEmail } as never,
    );

    const first = await svc.sendHourlyOpenReportsDigest();
    expect(first).toEqual({ sent: true, openCount: 3 });
    expect(sendEmail).toHaveBeenCalledTimes(1);

    const second = await svc.sendHourlyOpenReportsDigest();
    expect(second).toEqual({ sent: false, openCount: 3 });
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });
});
