import { BadRequestException, ForbiddenException } from '@nestjs/common';
import * as crypto from 'crypto';
import * as jwt from 'jsonwebtoken';
import { AuthService } from '../auth.service';
import { AppleTokenVerifierService } from '../apple-token-verifier.service';
import { CURRENT_TERMS_VERSION } from '../../config/terms.config';
import { createTypedMock } from '../../../test/helpers/mock-factory';
import { GeoService } from '../../locations/geo.service';

describe('D-B33: OAuth (Google/Apple) new-account terms enforcement & retry safety', () => {
  const origFlag = process.env.REQUIRE_TERMS_ON_REGISTER;

  afterEach(() => {
    if (origFlag === undefined) {
      delete process.env.REQUIRE_TERMS_ON_REGISTER;
    } else {
      process.env.REQUIRE_TERMS_ON_REGISTER = origFlag;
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
        create: jest.fn().mockResolvedValue({ id: 'u-signup-1', email: 'signup@example.test' }),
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
        emailVerified: true,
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

    // Stub googleClient.verifyIdToken so verifyGoogleIdToken runs its real stateless logic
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

  it('flag=false (default): creates new Google and Apple users without acceptTerms', async () => {
    delete process.env.REQUIRE_TERMS_ON_REGISTER;

    const g = buildAuthService();
    const gRes = await g.service.googleAuth({ credential: 'g-tok', nonce: 'google-nonce-1' });
    expect(gRes.accessToken).toBe('access-tok');
    expect(g.txMock.user.create).toHaveBeenCalledTimes(1);

    const a = buildAuthService();
    const aRes = await a.service.appleAuth({ identityToken: 'a-tok', nonce: 'raw-nonce' });
    expect(aRes.accessToken).toBe('access-tok');
    expect(a.txMock.user.create).toHaveBeenCalledTimes(1);
  });

  it('flag=true + no acceptTerms: rejects new Google and Apple users with IDENTICAL 400 TERMS_REQUIRED body as register and ZERO DB writes', async () => {
    process.env.REQUIRE_TERMS_ON_REGISTER = 'true';

    // 1. Register error body
    const r = buildAuthService();
    let registerBody: unknown;
    try {
      await r.service.signup({
        email: 'reg@example.test',
        username: 'reguser1',
        password: 'Password1',
      });
    } catch (err) {
      expect(err).toBeInstanceOf(BadRequestException);
      registerBody = (err as BadRequestException).getResponse();
    }

    // 2. Google error body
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

    // 3. Apple error body
    const a = buildAuthService();
    let appleBody: unknown;
    try {
      await a.service.appleAuth({ identityToken: 'a-tok', nonce: 'raw-nonce' });
    } catch (err) {
      expect(err).toBeInstanceOf(BadRequestException);
      appleBody = (err as BadRequestException).getResponse();
    }
    expect(a.prismaMock.$transaction).not.toHaveBeenCalled();
    expect(a.txMock.user.create).not.toHaveBeenCalled();
    expect(a.txMock.authIdentity.upsert).not.toHaveBeenCalled();
    expect(a.mailMock.sendWelcomeEmail).not.toHaveBeenCalled();
    expect(a.auditMock.logAudit).not.toHaveBeenCalled();

    // Exact contract identity across all three paths
    expect(registerBody).toEqual({
      statusCode: 400,
      code: 'TERMS_REQUIRED',
      message: 'يجب الموافقة على الشروط والأحكام لإنشاء الحساب',
    });
    expect(googleBody).toEqual(registerBody);
    expect(appleBody).toEqual(registerBody);
  });

  it('flag=true: ban/blacklist checks run BEFORE TERMS_REQUIRED', async () => {
    process.env.REQUIRE_TERMS_ON_REGISTER = 'true';

    const g = buildAuthService({ isGoogleBlocked: true });
    await expect(
      g.service.googleAuth({ credential: 'g-tok', nonce: 'google-nonce-1' }),
    ).rejects.toThrow(ForbiddenException);

    const a = buildAuthService({ isAppleBlocked: true });
    await expect(
      a.service.appleAuth({ identityToken: 'a-tok', nonce: 'raw-nonce' }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('flag=true: existing Google/Apple users and email-linking paths sign in normally without acceptTerms', async () => {
    process.env.REQUIRE_TERMS_ON_REGISTER = 'true';

    // Existing Google user (found by googleId)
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

    // Linking Google to existing email user (not found by googleId, found by email, authoritative workspace hd)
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

    // Existing Apple user (found by appleSub)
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

    // Linking Apple to existing unverified email user (not found by appleSub, found by email)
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

  it('RETRY SAFETY (Google): same credential + nonce succeeds on immediate retry with acceptTerms=true and stores termsVersion', async () => {
    process.env.REQUIRE_TERMS_ON_REGISTER = 'true';
    const g = buildAuthService();

    // 1st attempt: rejected with 400 TERMS_REQUIRED
    await expect(
      g.service.googleAuth({ credential: 'same-google-jwt', nonce: 'google-nonce-1' }),
    ).rejects.toThrow(BadRequestException);

    // 2nd attempt: exact same credential + nonce, now with acceptTerms=true
    const res = await g.service.googleAuth({
      credential: 'same-google-jwt',
      nonce: 'google-nonce-1',
      acceptTerms: true,
    });
    expect(res.accessToken).toBe('access-tok');
    expect(g.txMock.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          termsVersion: CURRENT_TERMS_VERSION,
          termsAcceptedAt: expect.any(Date),
        }),
      }),
    );
  });

  it('RETRY SAFETY (Apple with real AppleTokenVerifierService & RS256 JWT): same identityToken + nonce succeeds on immediate retry with acceptTerms=true', async () => {
    process.env.REQUIRE_TERMS_ON_REGISTER = 'true';

    // Generate a real ephemeral RSA-2048 keypair and sign a real Apple-format JWT
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = publicKey.export({ format: 'jwk' }) as { kty: string; n: string; e: string };
    const rawNonce = 'retry-safe-raw-nonce-12345';
    const hashedNonce = crypto.createHash('sha256').update(rawNonce).digest('hex');

    const identityToken = jwt.sign(
      {
        sub: 'apple-retry-sub-1',
        email: 'retryapple@example.test',
        email_verified: true,
        nonce: hashedNonce,
      },
      privateKey,
      {
        algorithm: 'RS256',
        keyid: 'test-kid-1',
        issuer: 'https://appleid.apple.com',
        audience: 'com.souqone.app',
        expiresIn: '5m',
      },
    );

    const realAppleVerifier = new AppleTokenVerifierService({
      clientId: 'com.souqone.app',
      keysFetcher: async () => [
        { kty: jwk.kty, kid: 'test-kid-1', use: 'sig', alg: 'RS256', n: jwk.n, e: jwk.e },
      ],
    });

    const a = buildAuthService({ appleVerifier: realAppleVerifier });

    // 1st attempt: rejected with 400 TERMS_REQUIRED (must NOT consume token/nonce)
    await expect(
      a.service.appleAuth({ identityToken, nonce: rawNonce }),
    ).rejects.toThrow(BadRequestException);
    expect(a.txMock.user.create).not.toHaveBeenCalled();

    // 2nd attempt: exact same identityToken + rawNonce, now with acceptTerms=true -> succeeds!
    const res = await a.service.appleAuth({
      identityToken,
      nonce: rawNonce,
      acceptTerms: true,
    });
    expect(res.accessToken).toBe('access-tok');
    expect(a.txMock.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          termsVersion: CURRENT_TERMS_VERSION,
          termsAcceptedAt: expect.any(Date),
        }),
      }),
    );
  });
});
