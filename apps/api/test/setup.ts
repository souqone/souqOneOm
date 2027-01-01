import * as path from 'path';
import * as dotenv from 'dotenv';

// Load .env.test BEFORE any NestJS/Prisma imports so DATABASE_URL is set correctly
dotenv.config({ path: path.resolve(__dirname, '..', '.env.test'), override: true });

import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { TerminusModule } from '@nestjs/terminus';
import { HttpModule } from '@nestjs/axios';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { BullModule } from '@nestjs/bull';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisModule } from '../src/redis/redis.module';
import { RedisService } from '../src/redis/redis.service';
import { AuthModule } from '../src/auth/auth.module';
import { PhoneAuthModule } from '../src/auth/phone-auth.module';
import { UsersModule } from '../src/users/users.module';
import { ListingsModule } from '../src/listings/listings.module';
import { ChatModule } from '../src/chat/chat.module';
import { FavoritesModule } from '../src/favorites/favorites.module';
import { NotificationsModule } from '../src/notifications/notifications.module';
import { UploadsModule } from '../src/uploads/uploads.module';
import { MailModule } from '../src/mail/mail.module';
import { CloudinaryModule } from '../src/cloudinary/cloudinary.module';
import { CarsModule } from '../src/cars/cars.module';
import { JobsModule } from '../src/jobs/jobs.module';
import { PartsModule } from '../src/parts/parts.module';
import { ServicesModule } from '../src/services/services.module';
import { applyBodyParsers } from '../src/common/utils/body-parser.util';
import { TransportModule } from '../src/transport/transport.module';
import { SearchModule } from '../src/search/search.module';
import { BusesModule } from '../src/buses/buses.module';
import { EquipmentModule } from '../src/equipment/equipment.module';
import { OperatorsModule } from '../src/operators/operators.module';
import { ReviewsModule } from '../src/reviews/reviews.module';
import { PaymentsModule } from '../src/payments/payments.module';
import { LocationsModule } from '../src/locations/locations.module';
import { SimilarModule } from '../src/similar/similar.module';
import { AdminAuditModule } from '../src/admin-audit/admin-audit.module';
import { AdminUsersModule } from '../src/admin-users/admin-users.module';
import { ModerationModule } from '../src/moderation/moderation.module';
import { UserBlocksModule } from '../src/moderation/user-blocks.module';
import { AdminModerationModule } from '../src/admin-moderation/admin-moderation.module';
import { VisibilityModule } from '../src/common/visibility.module';
import { ContactModule } from '../src/contact/contact.module';
import { WhatsappModule } from '../src/whatsapp/whatsapp.module';
import { AppController } from '../src/app.controller';
import { AppService } from '../src/app.service';
import { MailService } from '../src/mail/mail.service';
import { MEILI_CLIENT } from '../src/search/meili.provider';
import { cleanDatabase } from './cleanup';
import { SanitizeInterceptor } from '../src/common/interceptors/sanitize.interceptor';
import { NormalizeImagesInterceptor } from '../src/common/interceptors/normalize-images.interceptor';
import { GlobalExceptionFilter } from '../src/common/filters/http-exception.filter';
import { ClientContractGuard } from '../src/common/guards/client-contract.guard';
import {
  ALL_STRUCTURED_VALIDATION_DTOS,
  createAppValidationPipe,
} from '../src/common/pipes/validation-field-errors';
import request from 'supertest';
import { TEST_CLOUDINARY_CLOUD_NAME, freshImageUrl } from './helpers/test-images';
import { countFirstAttachAsUpload } from './helpers/stored-files';
import { StoredFilesService } from '../src/stored-files/stored-files.service';

/** Mock RedisService so tests don't need a running Redis instance */
class MockRedisService {
  private store = new Map<string, string>();
  private ttls = new Map<string, number>();
  async onModuleInit() {}
  async onModuleDestroy() {}
  getClient() { return null; }
  isReady() { return true; }
  async get<T>(key: string): Promise<T | null> {
    const v = this.store.get(key);
    return v ? JSON.parse(v) : null;
  }
  async set(key: string, value: any, ttl?: number) {
    this.store.set(key, JSON.stringify(value));
    if (ttl) this.ttls.set(key, ttl);
  }
  async del(key: string) { this.store.delete(key); this.ttls.delete(key); }
  async delPattern(pattern: string) {
    const regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$');
    for (const key of Array.from(this.store.keys())) {
      if (regex.test(key)) {
        this.store.delete(key);
        this.ttls.delete(key);
      }
    }
  }
  async exists(key: string) { return this.store.has(key); }
  async expire(key: string, seconds: number) { this.ttls.set(key, seconds); }
  async incr(key: string, ttl?: number): Promise<number> {
    const current = this.store.get(key);
    const val = current ? parseInt(current, 10) + 1 : 1;
    this.store.set(key, String(val));
    if (ttl) this.ttls.set(key, ttl);
    return val;
  }
  async getTTL(key: string): Promise<number> {
    return this.ttls.get(key) ?? -1;
  }
  async setNX(key: string, value: any, ttl?: number): Promise<boolean> {
    if (this.store.has(key)) return false;
    this.store.set(key, JSON.stringify(value));
    if (ttl) this.ttls.set(key, ttl);
    return true;
  }
  async trySetNX(key: string, value: string, ttl: number): Promise<'acquired' | 'exists'> {
    return (await this.setNX(key, value, ttl)) ? 'acquired' : 'exists';
  }
  async getOnlineUserIds(_userIds: string[]): Promise<Set<string>> { return new Set(); }
}

/**
 * Mock MailService — captures codes sent during tests without real external sends.
 * Typed against MailService, so a new mail method fails to compile here instead of
 * turning into a 500 in the E2E run.
 */
export class MockMailService implements Pick<MailService, keyof MailService> {
  public lastVerificationEmail?: { to: string; code: string };
  public lastPasswordResetEmail?: { to: string; code: string };
  public lastSocialLinkedEmail?: {
    to: string;
    provider: 'Google' | 'Apple';
    displayName?: string | null;
  };
  public lastSocialUnlinkedEmail?: {
    to: string;
    provider: 'Google' | 'Apple';
    displayName?: string | null;
  };
  public verificationEmails = new Map<string, string>();
  public passwordResetEmails = new Map<string, string>();

  async sendVerificationEmail(to: string, code: string): Promise<void> {
    this.lastVerificationEmail = { to, code };
    this.verificationEmails.set(to.toLowerCase(), code);
  }

  async sendPasswordResetEmail(to: string, code: string): Promise<void> {
    this.lastPasswordResetEmail = { to, code };
    this.passwordResetEmails.set(to.toLowerCase(), code);
  }

  async sendDeletionRequestEmail(
    _to: string,
    _scheduledAt: Date,
    _displayName?: string | null,
  ): Promise<void> {}

  async sendDeletionCancelledEmail(_to: string, _displayName?: string | null): Promise<void> {}

  async sendFinalDeletionEmail(_to: string, _displayName?: string | null): Promise<void> {}

  async sendPasswordChangedEmail(
    _to: string,
    _changedAt: Date,
    _displayName?: string | null,
  ): Promise<void> {}

  async sendWelcomeEmail(_to: string, _displayName?: string | null): Promise<void> {}

  async sendModerationDigestEmail(_to: string, _openCount: number): Promise<void> {}

  async sendAccountSuspendedEmail(
    _to: string,
    _suspendedUntil?: Date | null,
    _displayName?: string | null,
  ): Promise<void> {}

  async sendAccountBannedEmail(
    _to: string,
    _displayName?: string | null,
  ): Promise<void> {}

  async sendSocialLinkedEmail(
    to: string,
    provider: 'Google' | 'Apple',
    displayName?: string | null,
  ): Promise<void> {
    this.lastSocialLinkedEmail = { to, provider, displayName };
  }

  async sendSocialUnlinkedEmail(
    to: string,
    provider: 'Google' | 'Apple',
    displayName?: string | null,
  ): Promise<void> {
    this.lastSocialUnlinkedEmail = { to, provider, displayName };
  }

  clear() {
    this.lastVerificationEmail = undefined;
    this.lastPasswordResetEmail = undefined;
    this.lastSocialLinkedEmail = undefined;
    this.lastSocialUnlinkedEmail = undefined;
    this.verificationEmails.clear();
    this.passwordResetEmails.clear();
  }
}

/** No-op throttle guard — always allows requests */
class NoopThrottlerGuard extends ThrottlerGuard {
  protected async handleRequest(): Promise<boolean> {
    return true;
  }
}

let app: NestExpressApplication;
let prisma: PrismaService;

class TestThrottlerGuard extends ThrottlerGuard {
  protected async handleRequest(requestProps: any): Promise<boolean> {
    const req = requestProps.context.switchToHttp().getRequest();
    if (req.headers['x-rate-limit-test'] === 'true') {
      return super.handleRequest(requestProps);
    }
    return true;
  }
}

export async function createTestApp(options?: {
  useGlobalFilters?: boolean;
  useRealMeili?: boolean;
  enforceClientContract?: boolean;
}): Promise<INestApplication> {
  // Image URLs are accepted only from our own cloud (isTrustedImageUrl).
  process.env.CLOUDINARY_CLOUD_NAME = TEST_CLOUDINARY_CLOUD_NAME;
  const providers: Array<
    typeof AppService | { provide: typeof APP_GUARD; useClass: typeof TestThrottlerGuard | typeof ClientContractGuard }
  > = [
    AppService,
    { provide: APP_GUARD, useClass: TestThrottlerGuard },
  ];
  if (options?.enforceClientContract) {
    providers.push({ provide: APP_GUARD, useClass: ClientContractGuard });
  }

  const imports = [
      ...(options?.useRealMeili
        ? [
            BullModule.forRoot({
              url: process.env.REDIS_URL || 'redis://localhost:6379',
            }),
          ]
        : []),
      EventEmitterModule.forRoot(),
      ThrottlerModule.forRoot([{ ttl: 60000, limit: 10 }]), // Set a default low limit for tests
      PrismaModule,
      RedisModule,
      UserBlocksModule,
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
      TransportModule,
      SearchModule,
      BusesModule,
      SimilarModule,
      EquipmentModule,
      OperatorsModule,
      ReviewsModule,
      PaymentsModule,
      LocationsModule,
      AdminAuditModule,
      AdminUsersModule,
      ModerationModule,
      AdminModerationModule,
      VisibilityModule,
      ContactModule,
      TerminusModule,
      HttpModule,
      WhatsappModule,
    ];

  const builder = Test.createTestingModule({
    imports,
    controllers: [AppController],
    providers,
  })
    .overrideProvider(RedisService)
    .useClass(MockRedisService)
    .overrideProvider(MailService)
    .useClass(MockMailService);

  if (!options?.useRealMeili) {
    builder.overrideProvider(MEILI_CLIENT).useValue(null);
  }

  const moduleFixture: TestingModule = await builder.compile();

  app = moduleFixture.createNestApplication<NestExpressApplication>({ rawBody: true });
  // Express 5 defaults to 'simple'; keep 'extended' so key[]=a&key[]=b, repeated keys, and CSV all work
  app.set('query parser', 'extended');
  applyBodyParsers(app);

  // Strict CORS Allowlist (mirrors main.ts)
  const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:3000,http://localhost:3001')
    .split(',')
    .map((o) => o.trim());

  app.enableCors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
    credentials: true,
  });

  app.useGlobalPipes(createAppValidationPipe(ALL_STRUCTURED_VALIDATION_DTOS));

  const reflector = app.get(Reflector);
  app.useGlobalInterceptors(new SanitizeInterceptor(reflector), new NormalizeImagesInterceptor());

  if (options?.useGlobalFilters) {
    app.useGlobalFilters(new GlobalExceptionFilter());
  }

  app.setGlobalPrefix('api', {
    exclude: ['health/{*path}', ''],
  });

  // Listening once, for the whole suite. On a server that is not listening, supertest starts it for one request
  // and closes it when that request ends, which resets the requests sent beside it (ECONNRESET).
  await app.listen(0, '127.0.0.1');
  prisma = app.get(PrismaService);

  // In E2E tests against remote database, increase default interactive transaction timeout
  // to prevent WAN TLS round-trip latency from timing out 5s transactions in test environment only
  const origTransaction = prisma.$transaction.bind(prisma);
  prisma.$transaction = ((arg: any, options?: any) => {
    if (typeof arg === 'function') {
      return origTransaction(arg, { timeout: 30000, maxWait: 15000, ...options });
    }
    return origTransaction(arg, options);
  }) as any;

  countFirstAttachAsUpload(app.get(StoredFilesService));

  // Clean database before each test suite for full isolation
  await cleanDatabase(prisma);

  return app;
}

export function getApp(): INestApplication {
  return app;
}

export function getPrisma(): PrismaService {
  return prisma;
}

export function getMockMailService(): MockMailService {
  return app.get(MailService) as unknown as MockMailService;
}

export async function closeTestApp() {
  // Clean up test data after the suite finishes
  if (prisma) {
    try {
      await cleanDatabase(prisma);
    } catch {
      // Ignore cleanup errors during teardown
    }
    try {
      await prisma.$disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }
  if (app) {
    await app.close();
    app = undefined as any;
    prisma = undefined as any;
  }
}

/** Unique suffix for test isolation */
let counter = 0;
export function uniqueId(): string {
  return `${Date.now()}_${++counter}_${Math.random().toString(36).slice(2, 7)}`;
}

/** Register a new user and return the access token */
export async function registerUser(overrides?: {
  email?: string;
  username?: string;
  password?: string;
}): Promise<{ accessToken: string; refreshToken: string; user: any }> {
  const uid = uniqueId();
  const payload = {
    email: overrides?.email || `test_${uid}@test.com`,
    username: overrides?.username || `user_${uid}`,
    password: overrides?.password || 'TestPass123!',
  };

  await request(app.getHttpServer())
    .post('/api/auth/signup')
    .send(payload)
    .expect(201);

  // Verification gate: mark account as verified in test DB then login to obtain verified session tokens
  await prisma.user.update({
    where: { email: payload.email.toLowerCase() },
    data: { isVerified: true, emailVerifiedAt: new Date(), phone: '+96891234567' },
  });

  const loginRes = await request(app.getHttpServer())
    .post('/api/auth/login')
    .send({
      email: payload.email,
      password: payload.password,
    })
    .expect(201);

  return {
    accessToken: loginRes.body.accessToken,
    refreshToken: loginRes.body.refreshToken,
    user: loginRes.body.user,
  };
}

/** Register a new admin user and return tokens and password */
export async function registerAdmin(overrides?: {
  email?: string;
  username?: string;
  password?: string;
}): Promise<{ accessToken: string; refreshToken: string; user: any; password: string }> {
  const password = overrides?.password || 'AdminPass123!';
  const res = await registerUser({ ...overrides, password });
  await prisma.user.update({
    where: { id: res.user.id },
    data: { role: 'ADMIN' },
  });
  const loginRes = await request(app.getHttpServer())
    .post('/api/auth/login')
    .send({
      email: res.user.email,
      password,
    })
    .expect(201);
  return {
    accessToken: loginRes.body.accessToken,
    refreshToken: loginRes.body.refreshToken,
    user: loginRes.body.user,
    password,
  };
}

/** Register a new moderator user and return tokens and password */
export async function registerModerator(overrides?: {
  email?: string;
  username?: string;
  password?: string;
}): Promise<{ accessToken: string; refreshToken: string; user: any; password: string }> {
  const password = overrides?.password || 'ModPass123!';
  const res = await registerUser({ ...overrides, password });
  await prisma.user.update({
    where: { id: res.user.id },
    data: { role: 'MODERATOR' },
  });
  const loginRes = await request(app.getHttpServer())
    .post('/api/auth/login')
    .send({
      email: res.user.email,
      password,
    })
    .expect(201);
  return {
    accessToken: loginRes.body.accessToken,
    refreshToken: loginRes.body.refreshToken,
    user: loginRes.body.user,
    password,
  };
}

/** Helper to get or create a test Brand + CarModel for E2E tests */
export async function getTestBrandAndModel(): Promise<{ brandId: string; carModelId: string }> {
  let brand = await prisma.brand.findFirst({ where: { name: 'Toyota' }, include: { models: true } });
  if (!brand) {
    brand = await prisma.brand.create({
      data: {
        name: 'Toyota',
        slug: `toyota-${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        models: {
          create: [{ name: 'Camry', slug: `camry-${Date.now()}_${Math.random().toString(36).slice(2, 6)}` }],
        },
      },
      include: { models: true },
    });
  } else if (!brand.models || brand.models.length === 0) {
    const model = await prisma.carModel.create({
      data: { name: 'Camry', slug: `camry-${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, brandId: brand.id },
    });
    brand.models = [model];
  }
  return { brandId: brand.id, carModelId: brand.models[0].id };
}

/** Helper to generate valid listing payload with canonical IDs */
export async function getValidListingPayload(overrides?: any) {
  const { brandId, carModelId } = await getTestBrandAndModel();
  return {
    title: 'Toyota Camry 2022 for sale',
    description: 'Excellent condition, low mileage Toyota Camry',
    year: 2022,
    price: 8500,
    mileage: 25000,
    fuelType: 'PETROL',
    transmission: 'AUTOMATIC',
    condition: 'USED',
    governorateId: 1,
    wilayaId: 1,
    brandId,
    carModelId,
    dealType: 'SALE',
    bodyType: 'SEDAN',
    driveType: 'FWD',
    exteriorColor: 'WHITE',
    images: [freshImageUrl('car')],
    ...overrides,
  };
}

/** Login with existing credentials */
export async function loginUser(email: string, password: string) {
  const res = await request(app.getHttpServer())
    .post('/api/auth/login')
    .send({ email, password })
    .expect(201);

  return {
    accessToken: res.body.accessToken,
    refreshToken: res.body.refreshToken,
    user: res.body.user,
  };
}
