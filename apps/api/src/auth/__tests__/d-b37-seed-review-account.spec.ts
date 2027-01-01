import { AccountStatus, UserRole } from '@prisma/client';
import {
  runSeedReviewAccount,
  SeedReviewAccountLogger,
} from '../../../scripts/seed-review-account';
import { AuthService } from '../auth.service';
import { CURRENT_TERMS_VERSION } from '../../config/terms.config';
import { createTypedMock } from '../../../test/helpers/mock-factory';
import { GeoService } from '../../locations/geo.service';

describe('D-B37: seed-review-account script', () => {
  const TEST_EMAIL = 'AppReview.Demo@Example.Test';
  const TEST_PASSWORD = 'ReviewPass123!UniqueSecret';

  function createCapturedLogger() {
    const messages: string[] = [];
    const logger: SeedReviewAccountLogger = {
      log: jest.fn((m: string) => messages.push(m)),
      warn: jest.fn((m: string) => messages.push(m)),
      error: jest.fn((m: string) => messages.push(m)),
    };
    return { logger, messages };
  }

  function createPrismaMock(existingUser: Record<string, unknown> | null = null) {
    const createdUsers: Array<Record<string, unknown>> = [];
    const txMock = {
      user: {
        update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          ...data,
          id: existingUser?.id ?? 'u-exist-1',
          username: existingUser?.username ?? 'app_review_existing',
          tokenVersion: ((existingUser?.tokenVersion as number) ?? 0) + 1,
        })),
      },
      refreshToken: {
        updateMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
    };

    const prismaMock = {
      user: {
        findUnique: jest.fn().mockResolvedValue(existingUser),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const row = {
            id: 'u-review-1',
            tokenVersion: 0,
            phone: null,
            phoneE164: null,
            ...data,
          };
          createdUsers.push(row);
          return row;
        }),
        update: jest.fn(),
      },
      $transaction: jest.fn(async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock)),
      $disconnect: jest.fn().mockResolvedValue(undefined),
    };

    return { prismaMock, txMock, createdUsers };
  }

  it('dry-run writes nothing, prints database target and masked email, and never logs the password', async () => {
    const { prismaMock } = createPrismaMock(null);
    const { logger, messages } = createCapturedLogger();

    const res = await runSeedReviewAccount(
      {
        email: TEST_EMAIL,
        password: TEST_PASSWORD,
        apply: false,
        nodeEnv: 'production', // dry-run always allowed even in production
        databaseUrl: 'postgresql://user:supersecret@db.example.internal:5432/souqone_prod?sslmode=require',
        prisma: prismaMock as never,
      },
      logger,
    );

    expect(res.success).toBe(true);
    expect(res.dryRun).toBe(true);
    expect(res.exitCode).toBe(0);
    expect(res.action).toBe('CREATE');
    expect(prismaMock.user.create).not.toHaveBeenCalled();
    expect(prismaMock.user.update).not.toHaveBeenCalled();
    expect(prismaMock.$transaction).not.toHaveBeenCalled();

    const combinedLogs = messages.join('\n');
    expect(combinedLogs).toContain('db.example.internal:5432/souqone_prod');
    expect(combinedLogs).not.toContain('supersecret');
    expect(combinedLogs).not.toContain(TEST_PASSWORD);
    expect(combinedLogs).not.toContain(TEST_EMAIL.toLowerCase());
    expect(JSON.stringify(res)).not.toContain(TEST_PASSWORD);
  });

  it('--apply creates exactly one verified USER (no phone, terms + age confirmed) that can log in via AuthService.login', async () => {
    const { prismaMock, createdUsers } = createPrismaMock(null);
    const { logger, messages } = createCapturedLogger();

    const seedRes = await runSeedReviewAccount(
      {
        email: TEST_EMAIL,
        password: TEST_PASSWORD,
        apply: true,
        nodeEnv: 'development',
        databaseUrl: 'postgresql://u:p@localhost:5432/souqone_dev',
        prisma: prismaMock as never,
      },
      logger,
    );

    expect(seedRes.success).toBe(true);
    expect(seedRes.dryRun).toBe(false);
    expect(seedRes.exitCode).toBe(0);
    expect(seedRes.action).toBe('CREATE');
    expect(prismaMock.user.create).toHaveBeenCalledTimes(1);

    const createdData = prismaMock.user.create.mock.calls[0][0].data as Record<string, unknown>;
    expect(createdData).toEqual(
      expect.objectContaining({
        email: 'appreview.demo@example.test',
        displayName: 'App Review',
        role: UserRole.USER,
        status: AccountStatus.ACTIVE,
        isVerified: true,
        emailVerifiedAt: expect.any(Date),
        termsAcceptedAt: expect.any(Date),
        termsVersion: CURRENT_TERMS_VERSION,
        ageConfirmedAt: expect.any(Date),
      }),
    );
    expect(createdData.phone).toBeUndefined();
    expect(createdData.phoneE164).toBeUndefined();
    expect(createdData.passwordHash).not.toBe(TEST_PASSWORD);

    // Prove the created user logs in through real AuthService.login with the same email + password
    const createdRow = createdUsers[0];
    const loginPrisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(createdRow),
      },
    };
    const authService = new AuthService(
      loginPrisma as never,
      { sendVerificationEmail: jest.fn() } as never,
      {
        signAccessToken: jest.fn().mockResolvedValue('review-access-token'),
        generateRefreshToken: jest.fn().mockResolvedValue('review-refresh-token'),
        sanitizeUser: jest.fn((u: unknown) => u),
      } as never,
      {
        checkLockout: jest.fn().mockResolvedValue({ locked: false, ttlMinutes: 0 }),
        recordFailedAttempt: jest.fn(),
        resetLockout: jest.fn().mockResolvedValue(undefined),
        logAudit: jest.fn().mockResolvedValue(undefined),
      } as never,
      {} as never,
      {} as never,
      { assertCanAuthenticate: jest.fn().mockResolvedValue(undefined) } as never,
      {} as never,
      createTypedMock<GeoService>({ validateLocationPair: jest.fn() }),
      {} as never,
    );

    const loginRes = await authService.login({
      email: TEST_EMAIL,
      password: TEST_PASSWORD,
    });
    expect(loginRes).toEqual(
      expect.objectContaining({
        accessToken: 'review-access-token',
        refreshToken: 'review-refresh-token',
      }),
    );

    // Password never leaked in any log or return value
    expect(messages.join('\n')).not.toContain(TEST_PASSWORD);
    expect(JSON.stringify(seedRes)).not.toContain(TEST_PASSWORD);
  });

  it('idempotency: existing email is refused on --apply without --reset-password, and rotates only password+tokenVersion with --reset-password', async () => {
    const existing = {
      id: 'u-existing-1',
      email: 'appreview.demo@example.test',
      username: 'app_review_existing',
      role: UserRole.USER,
      status: AccountStatus.ACTIVE,
      tokenVersion: 3,
    };

    // 1. --apply without --reset-password -> refuses (exitCode 1)
    const m1 = createPrismaMock(existing);
    const l1 = createCapturedLogger();
    const res1 = await runSeedReviewAccount(
      {
        email: TEST_EMAIL,
        password: TEST_PASSWORD,
        apply: true,
        resetPassword: false,
        nodeEnv: 'development',
        prisma: m1.prismaMock as never,
      },
      l1.logger,
    );
    expect(res1.success).toBe(false);
    expect(res1.exitCode).toBe(1);
    expect(res1.error).toBe('USER_ALREADY_EXISTS');
    expect(m1.prismaMock.user.create).not.toHaveBeenCalled();
    expect(m1.prismaMock.$transaction).not.toHaveBeenCalled();
    expect(l1.messages.join('\n')).not.toContain(TEST_PASSWORD);

    // 2. --apply --reset-password -> updates ONLY passwordHash + tokenVersion increment, revokes refresh tokens
    const m2 = createPrismaMock(existing);
    const l2 = createCapturedLogger();
    const res2 = await runSeedReviewAccount(
      {
        email: TEST_EMAIL,
        password: TEST_PASSWORD,
        apply: true,
        resetPassword: true,
        nodeEnv: 'development',
        prisma: m2.prismaMock as never,
      },
      l2.logger,
    );
    expect(res2.success).toBe(true);
    expect(res2.exitCode).toBe(0);
    expect(res2.action).toBe('RESET_PASSWORD');
    expect(res2.tokenVersion).toBe(4);
    expect(res2.revokedTokensCount).toBe(2);
    expect(m2.txMock.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'u-existing-1' },
        data: {
          passwordHash: expect.any(String),
          tokenVersion: { increment: 1 },
        },
      }),
    );
    expect(l2.messages.join('\n')).not.toContain(TEST_PASSWORD);
  });

  it('production guard: refuses --apply when NODE_ENV=production unless --i-know-this-is-production is passed', async () => {
    const m1 = createPrismaMock(null);
    const l1 = createCapturedLogger();
    const blocked = await runSeedReviewAccount(
      {
        email: TEST_EMAIL,
        password: TEST_PASSWORD,
        apply: true,
        nodeEnv: 'production',
        iKnowThisIsProduction: false,
        databaseUrl: 'postgresql://u:p@prod.db.internal:5432/souqone',
        prisma: m1.prismaMock as never,
      },
      l1.logger,
    );
    expect(blocked.success).toBe(false);
    expect(blocked.exitCode).toBe(1);
    expect(blocked.error).toBe('PRODUCTION_CONFIRMATION_REQUIRED');
    expect(m1.prismaMock.user.findUnique).not.toHaveBeenCalled();
    expect(m1.prismaMock.user.create).not.toHaveBeenCalled();
    expect(l1.messages.join('\n')).toContain('prod.db.internal:5432/souqone');
    expect(l1.messages.join('\n')).not.toContain(TEST_PASSWORD);

    // With --i-know-this-is-production -> allowed
    const m2 = createPrismaMock(null);
    const l2 = createCapturedLogger();
    const allowed = await runSeedReviewAccount(
      {
        email: TEST_EMAIL,
        password: TEST_PASSWORD,
        apply: true,
        nodeEnv: 'production',
        iKnowThisIsProduction: true,
        databaseUrl: 'postgresql://u:p@prod.db.internal:5432/souqone',
        prisma: m2.prismaMock as never,
      },
      l2.logger,
    );
    expect(allowed.success).toBe(true);
    expect(allowed.exitCode).toBe(0);
    expect(m2.prismaMock.user.create).toHaveBeenCalledTimes(1);
    expect(l2.messages.join('\n')).not.toContain(TEST_PASSWORD);
  });
});
