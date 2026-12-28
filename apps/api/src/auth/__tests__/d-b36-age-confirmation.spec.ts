import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import * as crypto from 'crypto';
import * as jwt from 'jsonwebtoken';
import { AuthService } from '../auth.service';
import { AppleTokenVerifierService } from '../apple-token-verifier.service';
import { CURRENT_TERMS_VERSION } from '../../config/terms.config';
import { SignupDto } from '../dto/signup.dto';
import { GoogleAuthDto } from '../dto/google-auth.dto';
import { AppleAuthDto } from '../dto/apple-auth.dto';
import { createTypedMock } from '../../../test/helpers/mock-factory';
import { GeoService } from '../../locations/geo.service';

describe('D-B36: Age confirmation (18+) on new-account registration (Email/Google/Apple)', () => {
  const origTermsFlag = process.env.REQUIRE_TERMS_ON_REGISTER;
  const origAgeFlag = process.env.REQUIRE_AGE_CONFIRMATION_ON_REGISTER;

  afterEach(() => {
    if (origTermsFlag === undefined) {
      delete process.env.REQUIRE_TERMS_ON_REGISTER;
    } else {
      process.env.REQUIRE_TERMS_ON_REGISTER = origTermsFlag;
    }
    if (origAgeFlag === undefined) {
      delete process.env.REQUIRE_AGE_CONFIRMATION_ON_REGISTER;
    } else {
      process.env.REQUIRE_AGE_CONFIRMATION_ON_REGISTER = origAgeFlag;
    }
  });

  function buildAuthService(overrides?: {
    appleVerifier?: AppleTokenVerifierService;
    isGoogleBlocked?: boolean;
    isAppleBlocked?: boolean;
    googlePayload?: Record<string, unknown>;
  }) {
    const txMock = {
      user: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'u-created-1',
          status: 'ACTIVE',
          role: 'USER',
          ...data,
        })),
        update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'u-linked-1',
          email: 'existing@example.test',
          status: 'ACTIVE',
          role: 'USER',
          ...data,
        })),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue({
          id: 'u-linked-1',
          email: 'existing@example.test',
          isVerified: true,
          status: 'ACTIVE',
          role: 'USER',
        }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'u-linked-1',
          email: 'existing@example.test',
          isVerified: true,
          status: 'ACTIVE',
          role: 'USER',
        }),
      },
      authIdentity: {
        upsert: jest.fn().mockResolvedValue({}),
      },
    };

    const prismaMock = {
      user: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'u-signup-1',
          email: 'signup@example.test',
          ...data,
        })),
      },
      $transaction: jest.fn(async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock)),
    };

    const mailMock = {
      sendVerificationEmail: jest.fn().mockResolvedValue(undefined),
      sendWelcomeEmail: jest.fn().mockResolvedValue(undefined),
    };

    const tokensMock = {
      signAccessToken: jest.fn().mockResolvedValue('access-tok'),
      generateRefreshToken: jest.fn().mockResolvedValue('refresh-tok'),
      signVerificationToken: jest.fn().mockResolvedValue('verify-tok'),
      revokeAllRefreshTokens: jest.fn().mockResolvedValue(undefined),
      sanitizeUser: jest.fn((u: unknown) => u),
    };

    const auditMock = {
      assertSignupIpLimit: jest.fn().mockResolvedValue(false),
      releaseSignupIpSlot: jest.fn().mockResolvedValue(undefined),
      logAudit: jest.fn().mockResolvedValue(undefined),
    };

    const otpMock = {
      issue: jest.fn().mockResolvedValue('123456'),
      invalidateActive: jest.fn().mockResolvedValue(undefined),
    };

    const accountStatusMock = {
      assertCanAuthenticate: jest.fn().mockResolvedValue(undefined),
    };

    const banBlacklistMock = {
      isGoogleBlocked: jest.fn().mockResolvedValue(Boolean(overrides?.isGoogleBlocked)),
      isAppleBlocked: jest.fn().mockResolvedValue(Boolean(overrides?.isAppleBlocked)),
    };

    const defaultAppleVerifier = {
      verifyIdToken: jest.fn().mockResolvedValue({
        sub: 'apple-sub-1',
        email: 'newapple@example.test',
        isEmailVerified: true,
        isPrivateEmail: false,
      }),
    };

    const service = new AuthService(
      prismaMock as never,
      mailMock as never,
      tokensMock as never,
      auditMock as never,
      otpMock as never,
      {} as never,
      accountStatusMock as never,
      banBlacklistMock as never,
      createTypedMock<GeoService>({ validateLocationPair: jest.fn() }),
      (overrides?.appleVerifier ?? defaultAppleVerifier) as never,
    );

    const googleVerifyMock = jest.fn().mockResolvedValue({
      getPayload: () =>
        overrides?.googlePayload ?? {
          sub: 'google-sub-1',
          email: 'newgoogle@example.test',
          email_verified: true,
          name: 'New Google User',
          picture: 'https://cdn.example.test/pic.jpg',
          nonce: 'google-nonce-1',
        },
    });
    (service as unknown as { googleClient: { verifyIdToken: jest.Mock } }).googleClient = {
      verifyIdToken: googleVerifyMock,
    };

    return {
      service,
      prismaMock,
      txMock,
      mailMock,
      auditMock,
      banBlacklistMock,
      googleVerifyMock,
    };
  }

  it('flag=false (default): creates new Email, Google, and Apple users without ageConfirmed and does not persist ageConfirmedAt', async () => {
    delete process.env.REQUIRE_TERMS_ON_REGISTER;
    delete process.env.REQUIRE_AGE_CONFIRMATION_ON_REGISTER;

    const e = buildAuthService();
    await e.service.signup({
      email: 'newuser@example.test',
      username: 'newuser18',
      password: 'Password1!',
    });
    expect(e.prismaMock.user.create).toHaveBeenCalledTimes(1);
    const emailData = e.prismaMock.user.create.mock.calls[0][0].data as Record<string, unknown>;
    expect(emailData.ageConfirmedAt).toBeUndefined();

    const g = buildAuthService();
    const gRes = await g.service.googleAuth({ credential: 'g-tok', nonce: 'google-nonce-1' });
    expect(gRes.accessToken).toBe('access-tok');
    expect(g.txMock.user.create).toHaveBeenCalledTimes(1);
    const googleData = g.txMock.user.create.mock.calls[0][0].data as Record<string, unknown>;
    expect(googleData.ageConfirmedAt).toBeUndefined();

    const a = buildAuthService();
    const aRes = await a.service.appleAuth({ identityToken: 'a-tok', nonce: 'raw-nonce' });
    expect(aRes.accessToken).toBe('access-tok');
    expect(a.txMock.user.create).toHaveBeenCalledTimes(1);
    const appleData = a.txMock.user.create.mock.calls[0][0].data as Record<string, unknown>;
    expect(appleData.ageConfirmedAt).toBeUndefined();
  });

  it('flag=true + missing/false ageConfirmed: rejects Email, Google, and Apple with IDENTICAL 400 AGE_CONFIRMATION_REQUIRED body and ZERO DB writes', async () => {
    delete process.env.REQUIRE_TERMS_ON_REGISTER;
    process.env.REQUIRE_AGE_CONFIRMATION_ON_REGISTER = 'true';

    // Email signup
    const e = buildAuthService();
    let emailBody: unknown;
    try {
      await e.service.signup({
        email: 'newuser@example.test',
        username: 'newuser18',
        password: 'Password1!',
      });
    } catch (err) {
      expect(err).toBeInstanceOf(BadRequestException);
      emailBody = (err as BadRequestException).getResponse();
    }
    expect(e.prismaMock.user.create).not.toHaveBeenCalled();

    // Google new user (absent)
    const g = buildAuthService();
    let googleBody: unknown;
    try {
      await g.service.googleAuth({ credential: 'g-tok', nonce: 'google-nonce-1' });
    } catch (err) {
      expect(err).toBeInstanceOf(BadRequestException);
      googleBody = (err as BadRequestException).getResponse();
    }
    expect(g.prismaMock.$transaction).not.toHaveBeenCalled();
    expect(g.txMock.user.create).not.toHaveBeenCalled();
    expect(g.txMock.authIdentity.upsert).not.toHaveBeenCalled();
    expect(g.mailMock.sendWelcomeEmail).not.toHaveBeenCalled();
    expect(g.auditMock.logAudit).not.toHaveBeenCalled();

    // Apple new user (explicit false)
    const a = buildAuthService();
    let appleBody: unknown;
    try {
      await a.service.appleAuth({ identityToken: 'a-tok', nonce: 'raw-nonce', ageConfirmed: false });
    } catch (err) {
      expect(err).toBeInstanceOf(BadRequestException);
      appleBody = (err as BadRequestException).getResponse();
    }
    expect(a.prismaMock.$transaction).not.toHaveBeenCalled();
    expect(a.txMock.user.create).not.toHaveBeenCalled();
    expect(a.txMock.authIdentity.upsert).not.toHaveBeenCalled();
    expect(a.mailMock.sendWelcomeEmail).not.toHaveBeenCalled();
    expect(a.auditMock.logAudit).not.toHaveBeenCalled();

    // Contract test: identical body across all 3 paths
    expect(emailBody).toEqual({
      statusCode: 400,
      code: 'AGE_CONFIRMATION_REQUIRED',
      message: 'يجب تأكيد أن عمرك 18 سنة أو أكثر لإنشاء الحساب',
    });
    expect(googleBody).toEqual(emailBody);
    expect(appleBody).toEqual(emailBody);
  });

  it('flag=true + ageConfirmed=true: creates Email, Google, and Apple users with ageConfirmedAt persisted', async () => {
    delete process.env.REQUIRE_TERMS_ON_REGISTER;
    process.env.REQUIRE_AGE_CONFIRMATION_ON_REGISTER = 'true';

    const e = buildAuthService();
    await e.service.signup({
      email: 'newuser@example.test',
      username: 'newuser18',
      password: 'Password1!',
      ageConfirmed: true,
    });
    expect(e.prismaMock.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ ageConfirmedAt: expect.any(Date) }),
      }),
    );

    const g = buildAuthService();
    await g.service.googleAuth({ credential: 'g-tok', nonce: 'google-nonce-1', ageConfirmed: true });
    expect(g.txMock.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ ageConfirmedAt: expect.any(Date) }),
      }),
    );

    const a = buildAuthService();
    await a.service.appleAuth({ identityToken: 'a-tok', nonce: 'raw-nonce', ageConfirmed: true });
    expect(a.txMock.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ ageConfirmedAt: expect.any(Date) }),
      }),
    );
  });

  it('flag=true: ban/blacklist checks run BEFORE AGE_CONFIRMATION_REQUIRED', async () => {
    process.env.REQUIRE_AGE_CONFIRMATION_ON_REGISTER = 'true';

    const g = buildAuthService({ isGoogleBlocked: true });
    await expect(
      g.service.googleAuth({ credential: 'g-tok', nonce: 'google-nonce-1' }),
    ).rejects.toThrow(ForbiddenException);

    const a = buildAuthService({ isAppleBlocked: true });
    await expect(
      a.service.appleAuth({ identityToken: 'a-tok', nonce: 'raw-nonce' }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('flag=true: existing Google/Apple users and email-linking paths sign in normally without ageConfirmed', async () => {
    process.env.REQUIRE_AGE_CONFIRMATION_ON_REGISTER = 'true';

    const gExisting = buildAuthService();
    gExisting.prismaMock.user.findUnique.mockResolvedValueOnce({
      id: 'u-g-exist',
      email: 'newgoogle@example.test',
      googleId: 'google-sub-1',
      isVerified: true,
      status: 'ACTIVE',
      role: 'USER',
    });
    const gExistRes = await gExisting.service.googleAuth({ credential: 'g-tok', nonce: 'google-nonce-1' });
    expect(gExistRes.accessToken).toBe('access-tok');

    const gLink = buildAuthService({
      googlePayload: {
        sub: 'google-sub-1',
        email: 'newgoogle@example.test',
        email_verified: true,
        name: 'New Google User',
        picture: undefined,
        nonce: 'google-nonce-1',
        hd: 'example.test',
      },
    });
    gLink.prismaMock.user.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'u-email-exist',
        email: 'newgoogle@example.test',
        googleId: null,
        isVerified: false,
        status: 'ACTIVE',
        role: 'USER',
      });
    const gLinkRes = await gLink.service.googleAuth({ credential: 'g-tok', nonce: 'google-nonce-1' });
    expect(gLinkRes.accessToken).toBe('access-tok');
    expect(gLink.txMock.user.create).not.toHaveBeenCalled();

    const aExisting = buildAuthService();
    aExisting.prismaMock.user.findUnique.mockResolvedValueOnce({
      id: 'u-a-exist',
      email: 'newapple@example.test',
      appleSub: 'apple-sub-1',
      isVerified: true,
      status: 'ACTIVE',
      role: 'USER',
    });
    const aExistRes = await aExisting.service.appleAuth({ identityToken: 'a-tok', nonce: 'raw-nonce' });
    expect(aExistRes.accessToken).toBe('access-tok');

    const aLink = buildAuthService();
    aLink.prismaMock.user.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'u-email-exist-2',
        email: 'newapple@example.test',
        appleSub: null,
        isVerified: false,
        status: 'ACTIVE',
        role: 'USER',
      });
    const aLinkRes = await aLink.service.appleAuth({ identityToken: 'a-tok', nonce: 'raw-nonce' });
    expect(aLinkRes.accessToken).toBe('access-tok');
    expect(aLink.txMock.user.create).not.toHaveBeenCalled();
  });

  it('BOTH FLAGS ON: TERMS_REQUIRED comes FIRST, then AGE_CONFIRMATION_REQUIRED, then success persists both', async () => {
    process.env.REQUIRE_TERMS_ON_REGISTER = 'true';
    process.env.REQUIRE_AGE_CONFIRMATION_ON_REGISTER = 'true';

    // 1. Both missing -> TERMS_REQUIRED on Email, Google, Apple
    for (const run of [
      () =>
        buildAuthService().service.signup({
          email: 'both@example.test',
          username: 'bothuser1',
          password: 'Password1!',
        }),
      () => buildAuthService().service.googleAuth({ credential: 'g-tok', nonce: 'google-nonce-1' }),
      () => buildAuthService().service.appleAuth({ identityToken: 'a-tok', nonce: 'raw-nonce' }),
    ]) {
      let body: { code?: string } | undefined;
      try {
        await run();
      } catch (err) {
        expect(err).toBeInstanceOf(BadRequestException);
        body = (err as BadRequestException).getResponse() as { code?: string };
      }
      expect(body?.code).toBe('TERMS_REQUIRED');
    }

    // 2. acceptTerms=true, ageConfirmed missing -> AGE_CONFIRMATION_REQUIRED on Email, Google, Apple
    for (const run of [
      () =>
        buildAuthService().service.signup({
          email: 'both@example.test',
          username: 'bothuser1',
          password: 'Password1!',
          acceptTerms: true,
        }),
      () =>
        buildAuthService().service.googleAuth({
          credential: 'g-tok',
          nonce: 'google-nonce-1',
          acceptTerms: true,
        }),
      () =>
        buildAuthService().service.appleAuth({
          identityToken: 'a-tok',
          nonce: 'raw-nonce',
          acceptTerms: true,
        }),
    ]) {
      let body: { code?: string } | undefined;
      try {
        await run();
      } catch (err) {
        expect(err).toBeInstanceOf(BadRequestException);
        body = (err as BadRequestException).getResponse() as { code?: string };
      }
      expect(body?.code).toBe('AGE_CONFIRMATION_REQUIRED');
    }

    // 3. Both true -> succeeds and persists both termsAcceptedAt/termsVersion and ageConfirmedAt
    const g = buildAuthService();
    const res = await g.service.googleAuth({
      credential: 'g-tok',
      nonce: 'google-nonce-1',
      acceptTerms: true,
      ageConfirmed: true,
    });
    expect(res.accessToken).toBe('access-tok');
    expect(g.txMock.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          termsVersion: CURRENT_TERMS_VERSION,
          termsAcceptedAt: expect.any(Date),
          ageConfirmedAt: expect.any(Date),
        }),
      }),
    );
  });

  it('RETRY SAFETY (Google): same credential + nonce succeeds on immediate retry with ageConfirmed=true', async () => {
    delete process.env.REQUIRE_TERMS_ON_REGISTER;
    process.env.REQUIRE_AGE_CONFIRMATION_ON_REGISTER = 'true';
    const g = buildAuthService();

    await expect(
      g.service.googleAuth({ credential: 'same-google-jwt', nonce: 'google-nonce-1' }),
    ).rejects.toThrow(BadRequestException);
    expect(g.txMock.user.create).not.toHaveBeenCalled();

    const res = await g.service.googleAuth({
      credential: 'same-google-jwt',
      nonce: 'google-nonce-1',
      ageConfirmed: true,
    });
    expect(res.accessToken).toBe('access-tok');
    expect(g.googleVerifyMock).toHaveBeenCalledTimes(2);
    expect(g.txMock.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ ageConfirmedAt: expect.any(Date) }),
      }),
    );
  });

  it('RETRY SAFETY (Apple with real AppleTokenVerifierService & RS256 JWT): same identityToken + nonce succeeds on immediate retry with ageConfirmed=true', async () => {
    delete process.env.REQUIRE_TERMS_ON_REGISTER;
    process.env.REQUIRE_AGE_CONFIRMATION_ON_REGISTER = 'true';

    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = publicKey.export({ format: 'jwk' }) as { kty: string; n: string; e: string };
    const kid = 'test-kid-b36-1';
    const rawNonce = 'raw-mobile-nonce-b36-xyz';
    const hashedNonce = crypto.createHash('sha256').update(rawNonce).digest('hex');

    const identityToken = jwt.sign(
      {
        sub: 'apple-retry-b36-sub-1',
        email: 'retryappleb36@example.test',
        email_verified: true,
        nonce: hashedNonce,
      },
      privateKey,
      {
        algorithm: 'RS256',
        issuer: 'https://appleid.apple.com',
        audience: 'com.souqone.test',
        expiresIn: '10m',
        keyid: kid,
      },
    );

    const realVerifier = new AppleTokenVerifierService({
      clientId: 'com.souqone.test',
      keysFetcher: async () => [
        { kty: jwk.kty, kid, use: 'sig', alg: 'RS256', n: jwk.n, e: jwk.e },
      ],
    });

    const a = buildAuthService({ appleVerifier: realVerifier });

    await expect(
      a.service.appleAuth({ identityToken, nonce: rawNonce }),
    ).rejects.toThrow(BadRequestException);
    expect(a.txMock.user.create).not.toHaveBeenCalled();

    const res = await a.service.appleAuth({
      identityToken,
      nonce: rawNonce,
      ageConfirmed: true,
    });
    expect(res.accessToken).toBe('access-tok');
    expect(a.txMock.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ ageConfirmedAt: expect.any(Date) }),
      }),
    );
  });

  it('DTO validation: SignupDto, GoogleAuthDto, AppleAuthDto accept boolean ageConfirmed and reject non-boolean', async () => {
    const validSignup = plainToInstance(SignupDto, {
      email: 'ok@example.test',
      username: 'okuser1',
      password: 'Password1',
      ageConfirmed: true,
    });
    expect(await validate(validSignup)).toHaveLength(0);

    const badSignup = plainToInstance(SignupDto, {
      email: 'ok@example.test',
      username: 'okuser1',
      password: 'Password1',
      ageConfirmed: 'yes',
    });
    expect((await validate(badSignup)).some((e) => e.property === 'ageConfirmed')).toBe(true);

    const validGoogle = plainToInstance(GoogleAuthDto, { credential: 'tok', ageConfirmed: true });
    expect(await validate(validGoogle)).toHaveLength(0);

    const badGoogle = plainToInstance(GoogleAuthDto, { credential: 'tok', ageConfirmed: '1' });
    expect((await validate(badGoogle)).some((e) => e.property === 'ageConfirmed')).toBe(true);

    const validApple = plainToInstance(AppleAuthDto, {
      identityToken: 'tok',
      nonce: 'n1',
      ageConfirmed: true,
    });
    expect(await validate(validApple)).toHaveLength(0);

    const badApple = plainToInstance(AppleAuthDto, {
      identityToken: 'tok',
      nonce: 'n1',
      ageConfirmed: 18,
    });
    expect((await validate(badApple)).some((e) => e.property === 'ageConfirmed')).toBe(true);
  });
});
