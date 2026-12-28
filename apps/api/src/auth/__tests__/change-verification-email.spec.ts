/**
 * The races around changing the address of an unverified account: the database is made
 * to fail the way a concurrent request would, which HTTP calls cannot produce on demand.
 */
import { HttpException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AuthService } from '../auth.service';
import { AuthTokenService } from '../auth-token.service';
import { AuthAuditService } from '../auth-audit.service';
import { OtpService } from '../otp.service';
import { AccessTokenGate } from '../access-token-gate.service';
import { AccountStatusService } from '../account-status.service';
import { BanBlacklistService } from '../../ban-blacklist/ban-blacklist.service';
import { GeoService } from '../../locations/geo.service';
import { MailService } from '../../mail/mail.service';
import { PrismaService } from '../../prisma/prisma.service';

const USER = { id: 'u1', email: 'old@example.com', isVerified: false };

async function build() {
  const prisma = {
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id?: string } }) => (where.id ? { ...USER } : null)),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  const mail = { sendVerificationEmail: jest.fn().mockResolvedValue(undefined) };
  const tokens = { signVerificationToken: jest.fn().mockResolvedValue('verification-token') };
  const audit = { assertResendVerificationLimit: jest.fn(), assertChangeEmailAddressLimit: jest.fn() };
  const otp = { issue: jest.fn().mockResolvedValue('123456'), verify: jest.fn().mockResolvedValue('OK') };
  const moduleRef = await Test.createTestingModule({
    providers: [
      AuthService,
      { provide: PrismaService, useValue: prisma },
      { provide: MailService, useValue: mail },
      { provide: AuthTokenService, useValue: tokens },
      { provide: AuthAuditService, useValue: audit },
      { provide: OtpService, useValue: otp },
      { provide: AccessTokenGate, useValue: {} },
      { provide: AccountStatusService, useValue: { assertCanAuthenticate: jest.fn() } },
      { provide: BanBlacklistService, useValue: {} },
      { provide: GeoService, useValue: {} },
    ],
  }).compile();
  return { service: moduleRef.get(AuthService), prisma };
}

const refusal = (attempt: Promise<unknown>) =>
  attempt.then(
    () => { throw new Error('expected a refusal'); },
    (err: HttpException) => err.getResponse(),
  );

const prismaError = (code: string, target?: string[]) => Object.assign(new Error(code), { code, meta: { target } });

describe('a database write that loses to a concurrent request', () => {
  it.each([
    ['another account claims the address first', prismaError('P2002', ['email']), 'EMAIL_TAKEN'],
    ['the account is verified meanwhile', prismaError('P2025'), 'EMAIL_ALREADY_VERIFIED'],
  ])('changing the address when %s', async (_race, failure, code) => {
    const { service, prisma } = await build();
    prisma.user.update.mockRejectedValue(failure);

    const body = await refusal(service.changeVerificationEmail('u1', 'new@example.com'));

    expect(body).toMatchObject({ code });
  });

  it('verifies only the address the code was checked against', async () => {
    const { service, prisma } = await build();
    prisma.user.update.mockRejectedValue(prismaError('P2025'));

    const body = await refusal(service.verifyEmail('u1', '123456'));

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u1', email: USER.email },
      data: { isVerified: true, emailVerifiedAt: expect.any(Date) },
    });
    expect(body).toMatchObject({ code: 'OTP_EXPIRED' });
  });
});
