import * as dotenv from 'dotenv';
dotenv.config();

import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { PrismaClient, UserRole, AccountStatus } from '@prisma/client';
import { normalizeEmail, isValidNormalizedEmail } from '../src/auth/auth.validators';
import { maskEmail } from '../src/admin-users/utils/pii-masker.util';
import { CURRENT_TERMS_VERSION } from '../src/config/terms.config';
import { formatDatabaseTarget } from './bootstrap-admin';

export interface SeedReviewAccountLogger {
  log: (message: string) => void;
  warn: (message: string) => void;
  error: (message: string) => void;
}

const defaultLogger: SeedReviewAccountLogger = {
  log: (msg: string) => {
    process.stdout.write(`${msg}\n`);
  },
  warn: (msg: string) => {
    process.stderr.write(`${msg}\n`);
  },
  error: (msg: string) => {
    process.stderr.write(`${msg}\n`);
  },
};

export interface SeedReviewAccountOptions {
  email?: string;
  password?: string;
  apply?: boolean;
  resetPassword?: boolean;
  iKnowThisIsProduction?: boolean;
  nodeEnv?: string;
  databaseUrl?: string;
  prisma?: PrismaClient;
}

export interface SeedReviewAccountResult {
  success: boolean;
  dryRun: boolean;
  action?: 'CREATE' | 'RESET_PASSWORD' | 'ALREADY_EXISTS';
  userId?: string;
  emailMasked?: string;
  username?: string;
  tokenVersion?: number;
  revokedTokensCount?: number;
  message?: string;
  error?: string;
  exitCode: number;
}

function buildReviewUsername(normalizedEmail: string): string {
  const hash = crypto.createHash('sha256').update(normalizedEmail).digest('hex').slice(0, 8);
  return `app_review_${hash}`;
}

function validatePassword(password: string): string | null {
  if (password.length < 8) {
    return 'INVALID_PASSWORD_TOO_SHORT';
  }
  if (Buffer.byteLength(password, 'utf8') > 72) {
    return 'INVALID_PASSWORD_TOO_LONG';
  }
  if (!/^(?=.*[A-Z])(?=.*\d)/.test(password)) {
    return 'INVALID_PASSWORD_COMPLEXITY';
  }
  return null;
}

export async function runSeedReviewAccount(
  options: SeedReviewAccountOptions,
  logger: SeedReviewAccountLogger = defaultLogger,
): Promise<SeedReviewAccountResult> {
  const isApply = Boolean(options.apply);
  const resetPassword = Boolean(options.resetPassword);
  const iKnowThisIsProduction = Boolean(options.iKnowThisIsProduction);
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV;
  const dbTarget = formatDatabaseTarget(options.databaseUrl ?? process.env.DATABASE_URL);

  logger.log(`Target database: ${dbTarget} (NODE_ENV=${nodeEnv || 'unset'})`);

  // Production guard: refuse --apply in production unless explicitly acknowledged
  if (isApply && nodeEnv === 'production' && !iKnowThisIsProduction) {
    logger.error(
      'Error: Refusing to run --apply when NODE_ENV=production without --i-know-this-is-production.',
    );
    return {
      success: false,
      dryRun: false,
      exitCode: 1,
      error: 'PRODUCTION_CONFIRMATION_REQUIRED',
    };
  }

  const rawEmail = options.email ?? process.env.REVIEW_ACCOUNT_EMAIL;
  if (!rawEmail || typeof rawEmail !== 'string') {
    logger.error(
      'Error: No email provided. Pass email as CLI argument or set REVIEW_ACCOUNT_EMAIL.',
    );
    return { success: false, dryRun: !isApply, exitCode: 1, error: 'NO_EMAIL' };
  }

  const normalizedEmail = normalizeEmail(rawEmail);
  if (!normalizedEmail || !isValidNormalizedEmail(normalizedEmail)) {
    logger.error('Error: Provided email address is invalid.');
    return { success: false, dryRun: !isApply, exitCode: 1, error: 'INVALID_EMAIL' };
  }

  const emailMasked = maskEmail(normalizedEmail) || '***@***';

  const rawPassword = options.password ?? process.env.REVIEW_ACCOUNT_PASSWORD;
  if (!rawPassword || typeof rawPassword !== 'string') {
    logger.error('Error: REVIEW_ACCOUNT_PASSWORD environment variable is required.');
    return {
      success: false,
      dryRun: !isApply,
      exitCode: 1,
      error: 'NO_PASSWORD',
      emailMasked,
    };
  }

  const passwordErr = validatePassword(rawPassword);
  if (passwordErr) {
    logger.error(
      'Error: REVIEW_ACCOUNT_PASSWORD does not meet complexity requirements (8-72 bytes, >=1 uppercase, >=1 digit).',
    );
    return {
      success: false,
      dryRun: !isApply,
      exitCode: 1,
      error: passwordErr,
      emailMasked,
    };
  }

  const shouldDisconnect = !options.prisma;
  const prisma = options.prisma ?? new PrismaClient();

  try {
    const existing = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: {
        id: true,
        email: true,
        username: true,
        role: true,
        status: true,
        tokenVersion: true,
      },
    });

    if (existing) {
      if (!isApply) {
        logger.log(`[DRY-RUN] Account "${emailMasked}" already exists (userId=${existing.id}, role=${existing.role}).`);
        if (resetPassword) {
          logger.log(
            `[DRY-RUN] With --apply --reset-password, passwordHash would be updated and tokenVersion incremented (${existing.tokenVersion} -> ${existing.tokenVersion + 1}).`,
          );
        } else {
          logger.log(
            `[DRY-RUN] With --apply (without --reset-password), execution will refuse to overwrite the existing account.`,
          );
        }
        return {
          success: true,
          dryRun: true,
          action: resetPassword ? 'RESET_PASSWORD' : 'ALREADY_EXISTS',
          userId: existing.id,
          emailMasked,
          username: existing.username,
          tokenVersion: existing.tokenVersion,
          exitCode: 0,
          message: 'Existing account detected in dry-run mode',
        };
      }

      if (!resetPassword) {
        logger.error(
          `Error: User "${emailMasked}" already exists (userId=${existing.id}). Re-run with --reset-password to rotate password only.`,
        );
        return {
          success: false,
          dryRun: false,
          action: 'ALREADY_EXISTS',
          userId: existing.id,
          emailMasked,
          exitCode: 1,
          error: 'USER_ALREADY_EXISTS',
        };
      }

      // Apply password reset only (never touch other users or fields)
      const passwordHash = await bcrypt.hash(rawPassword, 10);
      const txResult = await prisma.$transaction(async (tx) => {
        const updated = await tx.user.update({
          where: { id: existing.id },
          data: {
            passwordHash,
            tokenVersion: { increment: 1 },
          },
          select: {
            id: true,
            username: true,
            tokenVersion: true,
          },
        });
        const revoked = await tx.refreshToken.updateMany({
          where: { userId: existing.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        return { updated, revokedCount: revoked.count };
      });

      logger.log(
        `SUCCESS: Password rotated for "${emailMasked}" (userId=${txResult.updated.id}, tokenVersion=${txResult.updated.tokenVersion}, revokedTokens=${txResult.revokedCount}).`,
      );
      return {
        success: true,
        dryRun: false,
        action: 'RESET_PASSWORD',
        userId: txResult.updated.id,
        emailMasked,
        username: txResult.updated.username,
        tokenVersion: txResult.updated.tokenVersion,
        revokedTokensCount: txResult.revokedCount,
        exitCode: 0,
        message: 'Review account password reset successfully',
      };
    }

    const username = buildReviewUsername(normalizedEmail);

    if (!isApply) {
      logger.log(`[DRY-RUN] Review Account Seed Preview (No changes made)`);
      logger.log(`- Database:     ${dbTarget}`);
      logger.log(`- Email:        ${emailMasked}`);
      logger.log(`- Username:     ${username}`);
      logger.log(`- Display Name: App Review`);
      logger.log(`- Role:         ${UserRole.USER}`);
      logger.log(`- Status:       ${AccountStatus.ACTIVE}`);
      logger.log(`- Verified:     true`);
      logger.log(`- Phone:        none`);
      logger.log(`- Terms:        ${CURRENT_TERMS_VERSION}`);
      logger.log(`- Age 18+:      confirmed`);
      logger.log(`To apply, re-run with --apply.`);
      return {
        success: true,
        dryRun: true,
        action: 'CREATE',
        emailMasked,
        username,
        exitCode: 0,
        message: 'Validation passed in dry-run mode',
      };
    }

    // Apply: create single normal USER account (same hashing/normalization as AuthService.signup)
    const passwordHash = await bcrypt.hash(rawPassword, 10);
    const now = new Date();
    const created = await prisma.user.create({
      data: {
        email: normalizedEmail,
        username,
        displayName: 'App Review',
        passwordHash,
        role: UserRole.USER,
        status: AccountStatus.ACTIVE,
        isVerified: true,
        emailVerifiedAt: now,
        termsAcceptedAt: now,
        termsVersion: CURRENT_TERMS_VERSION,
        ageConfirmedAt: now,
      },
      select: {
        id: true,
        username: true,
        role: true,
        status: true,
        tokenVersion: true,
      },
    });

    logger.log(
      `SUCCESS: Created App Review account "${emailMasked}" (userId=${created.id}, username=${created.username}, role=${created.role}).`,
    );
    return {
      success: true,
      dryRun: false,
      action: 'CREATE',
      userId: created.id,
      emailMasked,
      username: created.username,
      tokenVersion: created.tokenVersion,
      exitCode: 0,
      message: 'Review account created successfully',
    };
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : String(err);
    logger.error(`Error during seed-review-account execution: ${errMsg}`);
    return {
      success: false,
      dryRun: !isApply,
      exitCode: 1,
      error: 'INTERNAL_ERROR',
      emailMasked,
    };
  } finally {
    if (shouldDisconnect) {
      await prisma.$disconnect();
    }
  }
}

export function parseSeedReviewAccountArgs(argv: string[]): SeedReviewAccountOptions {
  let email: string | undefined;
  let apply = false;
  let resetPassword = false;
  let iKnowThisIsProduction = false;

  for (const arg of argv) {
    if (arg === '--apply') {
      apply = true;
    } else if (arg === '--reset-password') {
      resetPassword = true;
    } else if (arg === '--i-know-this-is-production') {
      iKnowThisIsProduction = true;
    } else if (arg.startsWith('--email=')) {
      email = arg.slice('--email='.length);
    } else if (!arg.startsWith('--')) {
      email = arg;
    }
  }

  return { email, apply, resetPassword, iKnowThisIsProduction };
}

if (require.main === module) {
  const options = parseSeedReviewAccountArgs(process.argv.slice(2));
  runSeedReviewAccount(options)
    .then((result) => {
      process.exit(result.exitCode);
    })
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      defaultLogger.error(`Fatal seed-review-account error: ${msg}`);
      process.exit(1);
    });
}
