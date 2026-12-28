/**
 * The guards around changing the address of an unverified account that need a
 * failure the database or the send limit cannot be made to produce over HTTP.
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
  const audit = { assertResendVerificationLimit: jest.fn().mockResolvedValue(undefined) };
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
  return { service: moduleRef.get(AuthService), prisma, mail, audit, otp };
}

const refusal = (attempt: Promise<unknown>) =>
  attempt.then(
    () => { throw new Error('expected a refusal'); },
    (err: HttpException) => err.getResponse(),
  );

const prismaError = (code: string, target?: string[]) => Object.assign(new Error(code), { code, meta: { target } });

describe('changeVerificationEmail', () => {
  it('binds the new code to the new address and only moves a still unverified account', async () => {
    const { service, prisma, otp, mail } = await build();

    await service.changeVerificationEmail('u1', ' New@Example.com ');

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u1', isVerified: false },
      data: { email: 'new@example.com' },
    });
    expect(otp.issue).toHaveBeenCalledWith('u1', 'EMAIL_VERIFY', expect.any(Number), 'new@example.com');
    expect(mail.sendVerificationEmail).toHaveBeenCalledWith('new@example.com', '123456');
  });

  it('refuses the address the account already has without using up the send limit', async () => {
    const { service, audit } = await build();

    const body = await refusal(service.changeVerificationEmail('u1', USER.email));

    expect(body).toMatchObject({ code: 'EMAIL_UNCHANGED' });
    expect(audit.assertResendVerificationLimit).not.toHaveBeenCalled();
  });

  it('keeps the address when the send limit is reached', async () => {
    const { service, prisma, audit } = await build();
    audit.assertResendVerificationLimit.mockRejectedValue(new HttpException({ code: 'RESEND_COOLDOWN' }, 429));

    const body = await refusal(service.changeVerificationEmail('u1', 'new@example.com'));

    expect(body).toMatchObject({ code: 'RESEND_COOLDOWN' });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('reports the address as taken when another account claims it first', async () => {
    const { service, prisma, otp } = await build();
    prisma.user.update.mockRejectedValue(prismaError('P2002', ['email']));

    const body = await refusal(service.changeVerificationEmail('u1', 'new@example.com'));

    expect(body).toMatchObject({ code: 'EMAIL_TAKEN' });
    expect(otp.issue).not.toHaveBeenCalled();
  });

  it('reports the account as verified when it was verified meanwhile', async () => {
    const { service, prisma } = await build();
    prisma.user.update.mockRejectedValue(prismaError('P2025'));

    const body = await refusal(service.changeVerificationEmail('u1', 'new@example.com'));

    expect(body).toMatchObject({ code: 'EMAIL_ALREADY_VERIFIED' });
  });
});

describe('verifyEmail after an address change', () => {
  it('checks the code against the current address and only verifies that address', async () => {
    const { service, prisma, otp } = await build();
    prisma.user.update.mockRejectedValue(prismaError('P2025'));

    const body = await refusal(service.verifyEmail('u1', '123456'));

    expect(otp.verify).toHaveBeenCalledWith('u1', 'EMAIL_VERIFY', '123456', USER.email);
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'u1', email: USER.email } }),
    );
    expect(body).toMatchObject({ code: 'OTP_EXPIRED' });
  });
});
