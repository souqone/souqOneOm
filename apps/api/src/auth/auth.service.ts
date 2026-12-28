import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, Optional, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import { OtpPurpose, AuthProvider, AccountStatus, ReportTargetType, User } from '@prisma/client';
import type { AlreadyVerified, AuthSession, VerificationChallenge } from './auth.types';
import { LoginDto } from './dto/login.dto';
import { SignupDto } from './dto/signup.dto';
import { GoogleAuthDto } from './dto/google-auth.dto';
import { AppleAuthDto } from './dto/apple-auth.dto';
import { MailService } from '../mail/mail.service';
import { AuthTokenService } from './auth-token.service';
import { AuthAuditService } from './auth-audit.service';
import { OtpService, OtpVerifyResult } from './otp.service';
import { AccessTokenGate } from './access-token-gate.service';
import { AccountStatusService } from './account-status.service';
import { BanBlacklistService } from '../ban-blacklist/ban-blacklist.service';
import { AppleTokenVerifierService } from './apple-token-verifier.service';
import { OTP_TTL_SECONDS } from './auth.constants';
import { isValidNormalizedEmail, normalizeEmail } from './auth.validators';
import { normalizePhoneStrict } from '../common/utils/normalize-phone';
import { redactEmails } from '../common/utils/mask-email';
import { ContentFilterService } from '../moderation/content-filter.service';
import { GeoService } from '../locations/geo.service';
import { throwFieldValidationError } from '../common/validation/field-error.helper';
import { isPrismaRecordNotFoundError, isPrismaUniqueError } from '../common/utils/prisma-error.util';
import type { FieldErrorCode } from '../common/pipes/validation-field-errors';
import {
  CURRENT_TERMS_VERSION,
  isRequireAgeConfirmationOnRegisterEnabled,
  isRequireTermsOnRegisterEnabled,
} from '../config/terms.config';

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const GOOGLE_IOS_CLIENT_ID = process.env.GOOGLE_IOS_CLIENT_ID || '';

const ALREADY_VERIFIED_MESSAGE = 'البريد موثق بالفعل. يرجى تسجيل الدخول.';

type OtpFailure = Exclude<OtpVerifyResult, 'OK'>;

const OTP_FAILURE_CODES: Record<OtpFailure, { fieldCode: FieldErrorCode; errorCode: string }> = {
  MISSING_OR_EXPIRED: { fieldCode: 'EXPIRED', errorCode: 'OTP_EXPIRED' },
  TOO_MANY_ATTEMPTS: { fieldCode: 'EXPIRED', errorCode: 'OTP_ATTEMPTS_EXCEEDED' },
  INVALID: { fieldCode: 'INCORRECT', errorCode: 'OTP_INVALID' },
};

const VERIFY_EMAIL_FAILURES: Record<OtpFailure, string> = {
  MISSING_OR_EXPIRED: 'لا يوجد رمز تحقق مرسل. اطلب رمز جديد.',
  TOO_MANY_ATTEMPTS: 'تم تجاوز عدد المحاولات. اطلب رمزاً جديداً.',
  INVALID: 'رمز التحقق غير صحيح',
};

const RESET_PASSWORD_FAILURES: Record<OtpFailure, string> = {
  MISSING_OR_EXPIRED: 'رمز إعادة التعيين منتهي. اطلب رمزاً جديداً.',
  TOO_MANY_ATTEMPTS: 'تم تجاوز عدد المحاولات. اطلب رمزاً جديداً.',
  INVALID: 'رمز إعادة التعيين غير صحيح',
};

function rejectOtp(failure: OtpFailure, messages: Record<OtpFailure, string>): never {
  const { fieldCode, errorCode } = OTP_FAILURE_CODES[failure];
  throwFieldValidationError('code', fieldCode, messages[failure], errorCode);
}

function loginRefused(code: string, message: string): UnauthorizedException {
  return new UnauthorizedException({ statusCode: 401, code, message });
}

/** One answer for an unknown address and a wrong password, so neither reveals the other. */
function invalidCredentials(): UnauthorizedException {
  return loginRefused('INVALID_CREDENTIALS', 'بيانات الدخول غير صحيحة');
}

function rejectVerifiedEmail(): never {
  throw new BadRequestException({
    statusCode: 400,
    code: 'EMAIL_ALREADY_VERIFIED',
    message: ALREADY_VERIFIED_MESSAGE,
  });
}

function rejectTakenEmail(): never {
  throwFieldValidationError('email', 'TAKEN', 'البريد الإلكتروني مستخدم بالفعل', 'EMAIL_TAKEN');
}

function rejectTakenUsername(): never {
  throwFieldValidationError('username', 'TAKEN', 'اسم المستخدم مستخدم بالفعل', 'USERNAME_TAKEN');
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly googleClient: OAuth2Client;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailService: MailService,
    private readonly tokens: AuthTokenService,
    private readonly audit: AuthAuditService,
    private readonly otp: OtpService,
    private readonly accessTokenGate: AccessTokenGate,
    private readonly accountStatusService: AccountStatusService,
    private readonly banBlacklistService: BanBlacklistService,
    private readonly geoService: GeoService,
    @Optional()
    private readonly appleVerifier?: AppleTokenVerifierService,
    @Optional()
    private readonly contentFilter?: ContentFilterService,
  ) {
    this.googleClient = new OAuth2Client(GOOGLE_CLIENT_ID);
  }

  private assertTermsAcceptedForRegistration(acceptTerms?: boolean): void {
    if (isRequireTermsOnRegisterEnabled() && acceptTerms !== true) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'TERMS_REQUIRED',
        message: 'يجب الموافقة على الشروط والأحكام لإنشاء الحساب',
      });
    }
  }

  private assertAgeConfirmedForRegistration(ageConfirmed?: boolean): void {
    if (isRequireAgeConfirmationOnRegisterEnabled() && ageConfirmed !== true) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'AGE_CONFIRMATION_REQUIRED',
        message: 'يجب تأكيد أن عمرك 18 سنة أو أكثر لإنشاء الحساب',
      });
    }
  }

  private async startEmailVerification(userId: string, email: string): Promise<VerificationChallenge> {
    const emailSent = await this.sendVerificationCode(userId, email);
    const verificationToken = await this.tokens.signVerificationToken(userId);
    return { requiresVerification: true, verificationToken, emailSent, user: { email } };
  }

  private async sendVerificationCode(userId: string, email: string): Promise<boolean> {
    const code = await this.otp.issue(userId, OtpPurpose.EMAIL_VERIFY, OTP_TTL_SECONDS, email);
    try {
      await this.mailService.sendVerificationEmail(email, code);
      return true;
    } catch {
      this.logger.error(`Failed to send verification email for user ${userId}`);
      return false;
    }
  }

  /** The app sends a governorate without a wilaya (0) when the user stops half way: only the names are kept then. */
  private async signupLocation({ governorateId, wilayaId }: SignupDto) {
    if (!governorateId || !wilayaId) return {};
    await this.geoService.validateLocationPair(governorateId, wilayaId);
    return { governorateId, wilayaId };
  }

  async signup(dto: SignupDto, ip?: string) {
    let signupSlotReserved = false;
    if (ip) {
      signupSlotReserved = await this.audit.assertSignupIpLimit(ip);
    }

    let email: string;
    let user: { id: string };
    try {
      email = normalizeEmail(dto.email);
      if (!isValidNormalizedEmail(email)) {
        throwFieldValidationError('email', 'INVALID_FORMAT', 'البريد الإلكتروني غير صالح', 'INVALID_EMAIL');
      }
      const username = dto.username.trim().toLowerCase();

      this.assertTermsAcceptedForRegistration(dto.acceptTerms);
      this.assertAgeConfirmedForRegistration(dto.ageConfirmed);

      const filterCheck = await this.contentFilter?.assertFieldsAllowed({
        username,
        displayName: dto.displayName,
      });

      let normalizedPhone: string | undefined = undefined;
      if (dto.phone !== undefined && dto.phone !== null && dto.phone.trim() !== '') {
        const strict = normalizePhoneStrict(dto.phone);
        if (!strict) {
          throwFieldValidationError('phone', 'INVALID_FORMAT', 'رقم الهاتف غير صالح أو غير مدعوم في دولتك', 'INVALID_PHONE');
        }
        normalizedPhone = strict.e164;
      }

      const existingUserByUsername = await this.prisma.user.findFirst({
        where: {
          username: {
            equals: username,
            mode: 'insensitive',
          },
        },
        select: { id: true },
      });
      if (existingUserByUsername) {
        rejectTakenUsername();
      }

      const location = await this.signupLocation(dto);

      const passwordHash = await bcrypt.hash(dto.password, 10);
      const termsData =
        dto.acceptTerms === true
          ? { termsAcceptedAt: new Date(), termsVersion: CURRENT_TERMS_VERSION }
          : {};
      const ageData = dto.ageConfirmed === true ? { ageConfirmedAt: new Date() } : {};

      user = await this.prisma.user.create({
        data: {
          email, username, displayName: dto.displayName, passwordHash, phone: normalizedPhone,
          country: dto.country,
          governorate: dto.governorate,
          city: dto.city,
          ...location,
          ...termsData,
          ...ageData,
        },
      });
      signupSlotReserved = false;

      if (filterCheck?.flagged) {
        await this.contentFilter?.reportFlaggedContent({
          targetType: ReportTargetType.USER,
          targetId: user.id,
          targetOwnerId: user.id,
        });
      }
    } catch (err: any) {
      if (signupSlotReserved) {
        await this.audit.releaseSignupIpSlot(ip);
      }
      if (isPrismaUniqueError(err, 'email')) rejectTakenEmail();
      if (isPrismaUniqueError(err)) rejectTakenUsername();
      throw err;
    }

    return this.startEmailVerification(user.id, email);
  }

  private async startSession(user: User): Promise<AuthSession> {
    const accessToken = await this.tokens.signAccessToken(user);
    const refreshToken = await this.tokens.generateRefreshToken(user.id);
    return { accessToken, refreshToken, user: this.tokens.sanitizeUser(user) };
  }

  async login(dto: LoginDto, ip?: string, userAgent?: string): Promise<AuthSession | VerificationChallenge> {
    const email = normalizeEmail(dto.email);

    // Brute-force lockout check
    const lockout = await this.audit.checkLockout(email);
    if (lockout.locked) {
      await this.audit.logAudit({ email, success: false, reason: 'ACCOUNT_LOCKED', ip, userAgent });
      throw loginRefused(
        'LOGIN_LOCKED',
        `تم قفل الحساب مؤقتاً بسبب محاولات فاشلة متعددة. حاول مرة أخرى بعد ${lockout.ttlMinutes} دقيقة.`,
      );
    }

    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      await this.audit.recordFailedAttempt(email);
      await this.audit.logAudit({ email, success: false, reason: 'USER_NOT_FOUND', ip, userAgent });
      throw invalidCredentials();
    }

    if (!user.passwordHash) {
      if (user.appleSub) {
        await this.audit.logAudit({ email, userId: user.id, success: false, reason: 'APPLE_ONLY', ip, userAgent });
        throw loginRefused('APPLE_SIGN_IN_REQUIRED', 'هذا الحساب مسجل بواسطة Apple. استخدم تسجيل الدخول بـ Apple.');
      }
      if (user.googleId) {
        await this.audit.logAudit({ email, userId: user.id, success: false, reason: 'GOOGLE_ONLY', ip, userAgent });
        throw loginRefused('GOOGLE_SIGN_IN_REQUIRED', 'هذا الحساب مسجل بواسطة Google. استخدم تسجيل الدخول بـ Google.');
      }
      await this.audit.logAudit({ email, userId: user.id, success: false, reason: 'PHONE_ONLY', ip, userAgent });
      throw loginRefused('PHONE_SIGN_IN_REQUIRED', 'هذا الحساب مسجل بواسطة رقم الهاتف. استخدم تسجيل الدخول برقم الهاتف.');
    }
    const ok = await bcrypt.compare(dto.password, user.passwordHash);
    if (!ok) {
      await this.audit.recordFailedAttempt(email);
      await this.audit.logAudit({ email, userId: user.id, success: false, reason: 'WRONG_PASSWORD', ip, userAgent });
      throw invalidCredentials();
    }

    try {
      await this.accountStatusService.assertCanAuthenticate(user);
    } catch (err: any) {
      if (err instanceof ForbiddenException) {
        const res = err.getResponse() as any;
        const reason = res?.code === 'ACCOUNT_BANNED' ? 'ACCOUNT_BANNED' : 'ACCOUNT_SUSPENDED';
        await this.audit.logAudit({ email, userId: user.id, success: false, reason, ip, userAgent });
      }
      throw err;
    }

    // Check if user is verified before issuing session tokens
    if (!user.isVerified) {
      await this.audit.resetLockout(email);
      await this.audit.logAudit({ email, userId: user.id, success: false, reason: 'EMAIL_NOT_VERIFIED', ip, userAgent });

      return this.startEmailVerification(user.id, email);
    }

    // Reset lockout on success
    await this.audit.resetLockout(email);
    await this.audit.logAudit({ email, userId: user.id, success: true, ip, userAgent });

    return this.startSession(user);
  }

  async refresh(token: string) {
    const result = await this.tokens.rotateRefreshToken(token);
    if (!result) {
      throw new UnauthorizedException('رمز التجديد غير صالح أو منتهي');
    }
    return result;
  }

  async verifyGoogleIdToken(idToken: string, nonce?: string) {
    const audiences = [GOOGLE_CLIENT_ID, GOOGLE_IOS_CLIENT_ID].filter(Boolean);
    let payload;
    try {
      const ticket = await this.googleClient.verifyIdToken({
        idToken,
        audience: audiences.length > 0 ? (audiences.length === 1 ? audiences[0] : audiences) : GOOGLE_CLIENT_ID,
      });
      payload = ticket.getPayload();
    } catch {
      throw new UnauthorizedException('رمز Google غير صالح');
    }

    if (!payload || !payload.email) {
      throw new UnauthorizedException('لم يتم العثور على بريد إلكتروني في حساب Google');
    }

    if (payload.email_verified !== true) {
      throw new UnauthorizedException('البريد الإلكتروني لحساب Google غير موثق');
    }

    // Nonce validation for CSRF protection
    if (nonce && payload.nonce !== nonce) {
      throw new UnauthorizedException('رمز التحقق (nonce) غير متطابق — محاولة غير آمنة');
    }

    return payload;
  }

  async googleAuth(dto: GoogleAuthDto, ip?: string, userAgent?: string) {
    const payload = await this.verifyGoogleIdToken(dto.credential, dto.nonce);

    const { email, sub: googleId, name, picture } = payload;
    const hd = (payload as any).hd;
    const normalizedEmail = normalizeEmail(email);
    const isGoogleAuthoritative =
      normalizedEmail.endsWith('@gmail.com') || Boolean(hd && String(hd).trim().length > 0);

    // Check if user exists by googleId
    let user = await this.prisma.user.findUnique({ where: { googleId } });

    if (!user || user.googleId !== googleId) {
      const isBlocked = await this.banBlacklistService.isGoogleBlocked(googleId);
      if (isBlocked) {
        await this.audit.logAudit({
          email: normalizedEmail,
          userId: user?.id,
          success: false,
          reason: 'ACCOUNT_BANNED',
          method: 'GOOGLE',
          ip,
          userAgent,
        });
        throw new ForbiddenException({
          statusCode: 403,
          code: 'ACCOUNT_BANNED',
          message: 'تم حظر حسابك لمخالفة شروط الاستخدام',
        });
      }
    }

    if (user) {
      if (
        !user.isVerified &&
        isGoogleAuthoritative &&
        normalizeEmail(user.email) === normalizedEmail &&
        (user.status ?? 'ACTIVE') === 'ACTIVE'
      ) {
        const targetUserId = user.id;
        user = await this.prisma.$transaction(async (tx) => {
          const res = await tx.user.updateMany({
            where: {
              id: targetUserId,
              isVerified: false,
              status: { not: AccountStatus.BANNED },
            },
            data: {
              isVerified: true,
              emailVerifiedAt: new Date(),
            },
          });
          if (res.count === 0) {
            const fresh = await tx.user.findUnique({
              where: { id: targetUserId },
              select: { status: true },
            });
            if (fresh?.status === AccountStatus.BANNED) {
              throw new ForbiddenException({
                statusCode: 403,
                code: 'ACCOUNT_BANNED',
                message: 'تم حظر حسابك لمخالفة شروط الاستخدام',
              });
            }
          }
          if (res.count > 0) {
            await this.otp.invalidateActive(targetUserId, OtpPurpose.EMAIL_VERIFY, tx);
          }
          return tx.user.findUnique({ where: { id: targetUserId } });
        });
      }
    } else {
      // Check if user exists by email
      user = await this.prisma.user.findUnique({ where: { email: normalizedEmail } });

      if (!user) {
        this.assertTermsAcceptedForRegistration(dto.acceptTerms);
      this.assertAgeConfirmedForRegistration(dto.ageConfirmed);

        // Create new user from Google with dual-write to auth_identities
        for (let attempt = 1; ; attempt++) {
          try {
            user = await this.prisma.$transaction(async (tx) => {
              const username = normalizedEmail.split('@')[0] + '_' + crypto.randomBytes(3).toString('hex');
              const u = await tx.user.create({
                data: {
                  email: normalizedEmail,
                  username,
                  displayName: name || username,
                  googleId,
                  avatarUrl: picture,
                  isVerified: true,
                  emailVerifiedAt: new Date(),
                  ...(dto.acceptTerms === true
                    ? { termsAcceptedAt: new Date(), termsVersion: CURRENT_TERMS_VERSION }
                    : {}),
                  ...(dto.ageConfirmed === true ? { ageConfirmedAt: new Date() } : {}),
                },
              });
              await tx.authIdentity.upsert({
                where: {
                  provider_providerUserId: {
                    provider: AuthProvider.GOOGLE,
                    providerUserId: googleId,
                  },
                },
                update: { userId: u.id },
                create: {
                  userId: u.id,
                  provider: AuthProvider.GOOGLE,
                  providerUserId: googleId,
                },
              });
              return u;
            });
            break;
          } catch (err: any) {
            if (err?.code === 'P2002') {
              const target = err?.meta?.target;
              const targetContains = (field: string): boolean => {
                if (Array.isArray(target)) {
                  return target.includes(field);
                }
                if (typeof target === 'string') {
                  return target.includes(field);
                }
                return false;
              };

              if (targetContains('username')) {
                if (attempt < 5) {
                  continue;
                }
                throw err;
              }

              // Any P2002 target other than username: check if user already exists by googleId
              const existing = await this.prisma.user.findUnique({ where: { googleId } });
              if (existing) {
                user = existing;
                break;
              }

              if (targetContains('email')) {
                throw new ConflictException({
                  statusCode: 409,
                  code: 'ACCOUNT_LINK_REQUIRED',
                  message: 'هذا البريد مسجل مسبقاً. يرجى تسجيل الدخول بحسابك أولاً، ثم ربط حساب Google من الملف الشخصي.',
                });
              }

              throw err;
            }

            throw err;
          }
        }

        if (user && user.email) {
          const newUserId = user.id;
          this.mailService
            .sendWelcomeEmail(user.email, user.displayName)
            .catch((err: any) => {
              this.logger.error(
                `Failed to send welcome email for new Google user ${newUserId}: ${redactEmails(err?.message || String(err))}`,
              );
            });
        }
      } else {
        // User exists with this email
        if (!isGoogleAuthoritative) {
          throw new ConflictException({
            statusCode: 409,
            code: 'ACCOUNT_LINK_REQUIRED',
            message: 'هذا البريد مسجل بالفعل. يرجى تسجيل الدخول بكلمة المرور لربط حساب Google.',
          });
        }

        if (!user.isVerified) {
          // Pre-hijacking mitigation: unverified account + authoritative Google + dual-write
          const targetUserId = user.id;
          const targetAvatarUrl = user.avatarUrl;
          user = await this.prisma.$transaction(async (tx) => {
            const res = await tx.user.updateMany({
              where: {
                id: targetUserId,
                status: { not: AccountStatus.BANNED },
              },
              data: {
                passwordHash: null,
                googleId,
                isVerified: true,
                emailVerifiedAt: new Date(),
                avatarUrl: targetAvatarUrl || picture,
              },
            });
            if (res.count === 0) {
              throw new ForbiddenException({
                statusCode: 403,
                code: 'ACCOUNT_BANNED',
                message: 'تم حظر حسابك لمخالفة شروط الاستخدام',
              });
            }
            await tx.authIdentity.upsert({
              where: {
                provider_providerUserId: {
                  provider: AuthProvider.GOOGLE,
                  providerUserId: googleId,
                },
              },
              update: { userId: targetUserId },
              create: {
                userId: targetUserId,
                provider: AuthProvider.GOOGLE,
                providerUserId: googleId,
              },
            });
            await this.otp.invalidateActive(targetUserId, OtpPurpose.EMAIL_VERIFY, tx);
            await this.otp.invalidateActive(targetUserId, OtpPurpose.PASSWORD_RESET, tx);
            await this.tokens.revokeAllRefreshTokens(targetUserId, tx);
            return tx.user.findUniqueOrThrow({ where: { id: targetUserId } });
          });
        } else if (user.passwordHash) {
          // Verified user with existing password
          throw new ConflictException({
            statusCode: 409,
            code: 'ACCOUNT_LINK_REQUIRED',
            message: 'هذا الحساب مسجل بالفعل بكلمة مرور. يرجى تسجيل الدخول بكلمة المرور لربط حساب Google.',
          });
        } else {
          // Verified user with no password (require explicit linking, no silent link)
          if (user.googleId && user.googleId !== googleId) {
            throw new ConflictException({
              statusCode: 409,
              code: 'ACCOUNT_LINK_REQUIRED',
              message: 'هذا الحساب مرتبط بحساب Google آخر.',
            });
          }

          if (!user.googleId) {
            throw new ConflictException({
              statusCode: 409,
              code: 'ACCOUNT_LINK_REQUIRED',
              message: 'هذا البريد مسجل مسبقاً. يرجى تسجيل الدخول بحسابك أولاً، ثم ربط حساب Google من الملف الشخصي.',
            });
          }
        }
      }
    }

    if (!user) {
      throw new UnauthorizedException('فشل تسجيل الدخول بواسطة Google');
    }

    await this.accountStatusService.assertCanAuthenticate(user);

    await this.audit.logAudit({ email: normalizedEmail, userId: user.id, success: true, method: 'GOOGLE', ip, userAgent });

    return this.startSession(user);
  }

  async appleAuth(dto: AppleAuthDto, ip?: string, userAgent?: string) {
    if (!this.appleVerifier) {
      throw new ServiceUnavailableException('خدمة تسجيل الدخول بواسطة Apple غير متوفرة حالياً');
    }
    const payload = await this.appleVerifier.verifyIdToken(dto.identityToken, dto.nonce);

    const { sub: appleSub, email } = payload;
    const normalizedEmail = email ? normalizeEmail(email) : undefined;

    // 1. Blacklist check BEFORE anything
    const isBlocked = await this.banBlacklistService.isAppleBlocked(appleSub);
    if (isBlocked) {
      if (normalizedEmail) {
        await this.audit.logAudit({
          email: normalizedEmail,
          success: false,
          reason: 'ACCOUNT_BANNED',
          method: 'APPLE',
          ip,
          userAgent,
        });
      }
      throw new ForbiddenException({
        statusCode: 403,
        code: 'ACCOUNT_BANNED',
        message: 'تم حظر حسابك لمخالفة شروط الاستخدام',
      });
    }

    // 2. Check if user exists by appleSub
    let user = await this.prisma.user.findUnique({ where: { appleSub } });

    if (user) {
      if (
        !user.isVerified &&
        normalizedEmail &&
        user.email &&
        normalizeEmail(user.email) === normalizedEmail &&
        (user.status ?? 'ACTIVE') === 'ACTIVE'
      ) {
        const targetUserId = user.id;
        user = await this.prisma.$transaction(async (tx) => {
          const res = await tx.user.updateMany({
            where: {
              id: targetUserId,
              isVerified: false,
              status: { not: AccountStatus.BANNED },
            },
            data: {
              isVerified: true,
              emailVerifiedAt: new Date(),
            },
          });
          if (res.count === 0) {
            const fresh = await tx.user.findUnique({
              where: { id: targetUserId },
              select: { status: true },
            });
            if (fresh?.status === AccountStatus.BANNED) {
              throw new ForbiddenException({
                statusCode: 403,
                code: 'ACCOUNT_BANNED',
                message: 'تم حظر حسابك لمخالفة شروط الاستخدام',
              });
            }
          }
          if (res.count > 0) {
            await this.otp.invalidateActive(targetUserId, OtpPurpose.EMAIL_VERIFY, tx);
          }
          return tx.user.findUnique({ where: { id: targetUserId } });
        });
      }
    } else {
      // User does NOT exist with this appleSub
      // If token has no email for a new user, reject with APPLE_EMAIL_REQUIRED (400)
      if (!normalizedEmail) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'APPLE_EMAIL_REQUIRED',
          message:
            'تعذّر الحصول على بريدك من Apple. افتح إعدادات Apple ID ثم تسجيل الدخول باستخدام Apple، وأزل تطبيق سوق ون ثم أعد المحاولة.',
        });
      }

      // Check if user exists by email
      user = await this.prisma.user.findUnique({ where: { email: normalizedEmail } });

      if (!user) {
        this.assertTermsAcceptedForRegistration(dto.acceptTerms);
      this.assertAgeConfirmedForRegistration(dto.ageConfirmed);

        // Create new user from Apple with dual-write to auth_identities
        const given = dto.fullName?.givenName?.trim() || '';
        const family = dto.fullName?.familyName?.trim() || '';
        const rawDisplayName = `${given} ${family}`.trim();
        const displayName = rawDisplayName.length > 0 ? rawDisplayName : 'مستخدم سوق ون';

        for (let attempt = 1; ; attempt++) {
          try {
            user = await this.prisma.$transaction(async (tx) => {
              const username = `apple_${crypto.randomBytes(4).toString('hex')}`;
              const createdUser = await tx.user.create({
                data: {
                  email: normalizedEmail,
                  username,
                  displayName,
                  appleSub,
                  isVerified: true,
                  emailVerifiedAt: new Date(),
                  ...(dto.acceptTerms === true
                    ? { termsAcceptedAt: new Date(), termsVersion: CURRENT_TERMS_VERSION }
                    : {}),
                  ...(dto.ageConfirmed === true ? { ageConfirmedAt: new Date() } : {}),
                },
              });

              await tx.authIdentity.upsert({
                where: {
                  provider_providerUserId: {
                    provider: AuthProvider.APPLE,
                    providerUserId: appleSub,
                  },
                },
                update: { userId: createdUser.id },
                create: {
                  userId: createdUser.id,
                  provider: AuthProvider.APPLE,
                  providerUserId: appleSub,
                },
              });

              return createdUser;
            });
            break;
          } catch (err: any) {
            if (err?.code === 'P2002') {
              const target = err?.meta?.target;
              const targetContains = (field: string): boolean => {
                if (Array.isArray(target)) {
                  return target.includes(field);
                }
                if (typeof target === 'string') {
                  return target.includes(field);
                }
                return false;
              };

              if (targetContains('username')) {
                if (attempt < 5) {
                  continue;
                }
                throw err;
              }

              // Any P2002 target other than username: check if user already exists by appleSub
              const existing = await this.prisma.user.findUnique({ where: { appleSub } });
              if (existing) {
                user = existing;
                break;
              }

              if (targetContains('email')) {
                throw new ConflictException({
                  statusCode: 409,
                  code: 'ACCOUNT_LINK_REQUIRED',
                  message: 'هذا البريد مسجل مسبقاً. يرجى تسجيل الدخول بحسابك أولاً، ثم ربط حساب Apple من الملف الشخصي.',
                });
              }

              throw err;
            }

            throw err;
          }
        }

        if (user && user.email) {
          const newUserId = user.id;
          this.mailService
            .sendWelcomeEmail(user.email, user.displayName)
            .catch((err: any) => {
              this.logger.error(
                `Failed to send welcome email for new Apple user ${newUserId}: ${redactEmails(err?.message || String(err))}`,
              );
            });
        }
      } else {
        // User exists with this email
        if (!user.isVerified) {
          // Pre-hijacking mitigation: unverified account + authoritative Apple + dual-write
          const targetUserId = user.id;
          user = await this.prisma.$transaction(async (tx) => {
            const res = await tx.user.updateMany({
              where: {
                id: targetUserId,
                status: { not: AccountStatus.BANNED },
              },
              data: {
                passwordHash: null,
                appleSub,
                isVerified: true,
                emailVerifiedAt: new Date(),
              },
            });
            if (res.count === 0) {
              throw new ForbiddenException({
                statusCode: 403,
                code: 'ACCOUNT_BANNED',
                message: 'تم حظر حسابك لمخالفة شروط الاستخدام',
              });
            }
            await tx.authIdentity.upsert({
              where: {
                provider_providerUserId: {
                  provider: AuthProvider.APPLE,
                  providerUserId: appleSub,
                },
              },
              update: { userId: targetUserId },
              create: {
                userId: targetUserId,
                provider: AuthProvider.APPLE,
                providerUserId: appleSub,
              },
            });
            await this.otp.invalidateActive(targetUserId, OtpPurpose.EMAIL_VERIFY, tx);
            await this.otp.invalidateActive(targetUserId, OtpPurpose.PASSWORD_RESET, tx);
            await this.tokens.revokeAllRefreshTokens(targetUserId, tx);
            return tx.user.findUniqueOrThrow({ where: { id: targetUserId } });
          });
        } else {
          // User exists and is verified with another login method: NEVER merge, NEVER modify
          throw new ConflictException({
            statusCode: 409,
            code: 'ACCOUNT_LINK_REQUIRED',
            message: 'هذا البريد مسجل بوسيلة دخول أخرى. سجّل الدخول بها أولاً، ثم اربط حساب Apple من الملف الشخصي.',
          });
        }
      }
    }

    if (!user) {
      throw new UnauthorizedException('فشل تسجيل الدخول بواسطة Apple');
    }

    await this.accountStatusService.assertCanAuthenticate(user);

    await this.audit.logAudit({
      email: normalizedEmail || (user.email ? normalizeEmail(user.email) : 'apple_user'),
      userId: user.id,
      success: true,
      method: 'APPLE',
      ip,
      userAgent,
    });

    return this.startSession(user);
  }

  async verifyEmail(userId: string, code: string): Promise<AuthSession | AlreadyVerified> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('المستخدم غير موجود');

    if (user.isVerified) {
      return {
        message: ALREADY_VERIFIED_MESSAGE,
        alreadyVerified: true,
      };
    }

    const address = user.email ?? undefined;
    const verifyResult = await this.otp.verify(userId, OtpPurpose.EMAIL_VERIFY, code, address);
    if (verifyResult !== 'OK') rejectOtp(verifyResult, VERIFY_EMAIL_FAILURES);

    await this.accountStatusService.assertCanAuthenticate(user);

    const updated = await this.markEmailVerified(userId, address);

    if (!user.isVerified && updated.email) {
      this.mailService
        .sendWelcomeEmail(updated.email, updated.displayName)
        .catch((err: any) => {
          this.logger.error(
            `Failed to send welcome email for user ${userId}: ${redactEmails(err?.message || String(err))}`,
          );
        });
    }

    return this.startSession(updated);
  }

  async resendVerification(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('المستخدم غير موجود');
    if (user.isVerified) return { message: 'البريد موثق بالفعل' };
    if (!user.email) {
      return { message: 'تم إرسال رمز تحقق جديد', emailSent: false };
    }

    await this.audit.assertResendVerificationLimit(userId);
    const emailSent = await this.sendVerificationCode(user.id, user.email);

    return { message: 'تم إرسال رمز تحقق جديد', emailSent };
  }

  async changeVerificationEmail(userId: string, newEmail: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('المستخدم غير موجود');
    if (user.isVerified) rejectVerifiedEmail();
    await this.accountStatusService.assertCanAuthenticate(user);

    const email = normalizeEmail(newEmail);
    await this.assertAddressIsNew(email, user.email);
    await this.audit.assertResendVerificationLimit(userId);
    await this.audit.assertChangeEmailAddressLimit(email);
    await this.moveUnverifiedAccount(userId, email);
    return this.startEmailVerification(userId, email);
  }

  /** Runs before the send limits, so a refused address does not use up the minute's wait. */
  private async assertAddressIsNew(email: string, current: string | null): Promise<void> {
    if (email === current) {
      throwFieldValidationError('email', 'INVALID_CHOICE', 'هذا هو بريدك الحالي. اكتب بريداً مختلفاً.', 'EMAIL_UNCHANGED');
    }
    const owner = await this.prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (owner) rejectTakenEmail();
  }

  private async moveUnverifiedAccount(userId: string, email: string): Promise<void> {
    try {
      await this.prisma.user.update({ where: { id: userId, isVerified: false }, data: { email } });
    } catch (err) {
      if (isPrismaUniqueError(err, 'email')) rejectTakenEmail();
      if (isPrismaRecordNotFoundError(err)) rejectVerifiedEmail();
      throw err;
    }
  }

  /**
   * The address is part of the condition: a change made while the code was being
   * checked must not leave the new address verified.
   */
  private async markEmailVerified(userId: string, address: string | undefined): Promise<User> {
    try {
      return await this.prisma.user.update({
        where: { id: userId, email: address },
        data: { isVerified: true, emailVerifiedAt: new Date() },
      });
    } catch (err) {
      if (isPrismaRecordNotFoundError(err)) rejectOtp('MISSING_OR_EXPIRED', VERIFY_EMAIL_FAILURES);
      throw err;
    }
  }

  async forgotPassword(email: string, ip?: string) {
    const normalizedEmail = normalizeEmail(email);

    // Rate limit check before database lookup for uniform timing & protection:
    const allowed = await this.audit.checkAndRecordForgotPasswordLimit(normalizedEmail, ip);
    if (!allowed) {
      return { message: 'إذا كان البريد مسجلاً ستصلك رسالة' };
    }

    const user = await this.prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (!user || !user.email) return { message: 'إذا كان البريد مسجلاً ستصلك رسالة' };

    const code = await this.otp.issue(user.id, OtpPurpose.PASSWORD_RESET, OTP_TTL_SECONDS);

    try {
      await this.mailService.sendPasswordResetEmail(user.email, code);
    } catch (err) {
      this.logger.error(
        `Failed to send password reset email for user ${user.id}`,
        err instanceof Error ? err.stack : String(err),
      );
    }
    return { message: 'إذا كان البريد مسجلاً ستصلك رسالة' };
  }

  async resetPassword(email: string, code: string, newPassword: string) {
    const user = await this.prisma.user.findUnique({ where: { email: normalizeEmail(email) } });
    // An unknown address answers like an expired code, so the reply does not reveal which addresses exist.
    if (!user) rejectOtp('MISSING_OR_EXPIRED', RESET_PASSWORD_FAILURES);

    const verifyResult = await this.otp.verify(user.id, OtpPurpose.PASSWORD_RESET, code);
    if (verifyResult !== 'OK') rejectOtp(verifyResult, RESET_PASSWORD_FAILURES);

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          tokenVersion: { increment: 1 },
        },
      });
      await this.tokens.revokeAllRefreshTokens(user.id, tx);
    });

    await this.accessTokenGate.invalidate(user.id);

    const changedAt = new Date();
    if (user.email) {
      this.mailService
        .sendPasswordChangedEmail(user.email, changedAt, user.displayName)
        .catch((err: any) => {
          this.logger.error(
            `Failed to send password changed email on reset for user ${user.id}: ${redactEmails(err?.message || String(err))}`,
          );
        });
    }

    return { message: 'تم تغيير كلمة المرور بنجاح' };
  }

  async logout(token: string) {
    await this.tokens.revokeRefreshToken(token);
    return { message: 'تم تسجيل الخروج بنجاح' };
  }
}
