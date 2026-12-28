/**
 * What the sign-in screens rely on: the location kept at signup, a stable code and
 * field name on each refusal, and changing the address of an unverified account.
 */
import request from 'supertest';
import { createTestApp, closeTestApp, getApp, getPrisma, getMockMailService, uniqueId } from './setup';
import { LOCATION, seedAdLocation } from './helpers/ad-payloads';

const PASSWORD = 'TestPass123!';

beforeAll(async () => {
  await createTestApp({ useGlobalFilters: true });
  await seedAdLocation(getPrisma());
});
afterAll(async () => { await closeTestApp(); });

const post = (path: string, body: object, token?: string) => {
  const call = request(getApp().getHttpServer()).post(`/api/auth/${path}`);
  if (token) call.set('Authorization', `Bearer ${token}`);
  return call.send(body);
};

async function signUp(extra: object = {}) {
  const uid = uniqueId();
  const account = { email: `screens_${uid}@test.com`, username: `screens_${uid}`, password: PASSWORD };
  const res = await post('signup', { ...account, ...extra }).expect(201);
  return { ...account, token: String(res.body.verificationToken) };
}

function codeSentTo(email: string): string {
  const code = getMockMailService().verificationEmails.get(email);
  if (!code) throw new Error(`no verification code was sent to ${email}`);
  return code;
}

describe('signup location', () => {
  it('keeps the chosen governorate and wilaya on the account', async () => {
    const { email } = await signUp({ ...LOCATION });

    const user = await getPrisma().user.findUniqueOrThrow({ where: { email } });

    expect(user.governorateId).toBe(LOCATION.governorateId);
    expect(user.wilayaId).toBe(LOCATION.wilayaId);
  });

  it('accepts a governorate without a wilaya, as the app sends it, and keeps neither id', async () => {
    const { email } = await signUp({ governorateId: LOCATION.governorateId, wilayaId: 0 });

    const user = await getPrisma().user.findUniqueOrThrow({ where: { email } });

    expect(user.governorateId).toBeNull();
    expect(user.wilayaId).toBeNull();
  });
});

describe('refusals name the field and carry a stable code', () => {
  it('names the username when it is taken', async () => {
    const { username } = await signUp();

    const res = await post('signup', { email: `other_${uniqueId()}@test.com`, username, password: PASSWORD }).expect(400);

    expect(res.body.code).toBe('USERNAME_TAKEN');
    expect(res.body.fieldErrors).toEqual([{ field: 'username', code: 'TAKEN' }]);
  });

  it('names the email when it is taken', async () => {
    const { email } = await signUp();

    const res = await post('signup', { email, username: `other_${uniqueId()}`, password: PASSWORD }).expect(400);

    expect(res.body.code).toBe('EMAIL_TAKEN');
    expect(res.body.fieldErrors).toEqual([{ field: 'email', code: 'TAKEN' }]);
  });

  it('names each field the request validation rejects', async () => {
    const res = await post('signup', { email: 'nope', username: `u_${uniqueId()}`, password: 'Ab1' }).expect(400);

    expect(res.body.fieldErrors).toEqual(
      expect.arrayContaining([
        { field: 'email', code: 'INVALID_FORMAT' },
        { field: 'password', code: 'TOO_SHORT' },
      ]),
    );
  });

  it('gives a wrong password its own login code', async () => {
    const { email } = await signUp();

    const res = await post('login', { email, password: 'WrongPass1' }).expect(401);

    expect(res.body.code).toBe('INVALID_CREDENTIALS');
  });

  it('names the code field when the verification code is wrong', async () => {
    const { email, token } = await signUp();
    const wrong = codeSentTo(email) === '000000' ? '111111' : '000000';

    const res = await post('verify-email', { code: wrong }, token).expect(400);

    expect(res.body.code).toBe('OTP_INVALID');
    expect(res.body.fieldErrors).toEqual([{ field: 'code', code: 'INCORRECT' }]);
  });
});

describe('changing the address of an unverified account', () => {
  const freshAddress = () => `new_${uniqueId()}@test.com`;

  it('moves the account to the new address and verifies it with the code sent there', async () => {
    const { token, username } = await signUp();
    const email = freshAddress();

    const changed = await post('change-email', { email }, token).expect(200);

    expect(changed.body).toMatchObject({ requiresVerification: true, emailSent: true, user: { email } });
    const verified = await post('verify-email', { code: codeSentTo(email) }, changed.body.verificationToken).expect(200);
    expect(verified.body.user).toMatchObject({ email, username, isVerified: true });
  });

  it('refuses an address that belongs to another account', async () => {
    const other = await signUp();
    const { token } = await signUp();

    const res = await post('change-email', { email: other.email }, token).expect(400);

    expect(res.body.code).toBe('EMAIL_TAKEN');
  });

  it('refuses once the account is verified', async () => {
    const { email, token } = await signUp();
    await post('verify-email', { code: codeSentTo(email) }, token).expect(200);

    const res = await post('change-email', { email: freshAddress() }, token).expect(400);

    expect(res.body.code).toBe('EMAIL_ALREADY_VERIFIED');
  });

  it('is closed to a caller without a verification token', async () => {
    await post('change-email', { email: freshAddress() }).expect(401);
  });
});
