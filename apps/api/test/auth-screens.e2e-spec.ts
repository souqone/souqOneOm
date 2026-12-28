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

const freshAddress = () => `new_${uniqueId()}@test.com`;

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
  it.each([
    ['both chosen', { ...LOCATION }, { ...LOCATION }],
    // The app sends wilayaId 0 when the user picks a governorate and stops there
    ['a governorate alone', { governorateId: LOCATION.governorateId, wilayaId: 0 }, { governorateId: null, wilayaId: null }],
  ])('keeps the pair on the account: %s', async (_case, sent, kept) => {
    const { email } = await signUp(sent);

    const user = await getPrisma().user.findUniqueOrThrow({ where: { email } });

    expect({ governorateId: user.governorateId, wilayaId: user.wilayaId }).toEqual(kept);
  });

  it('creates no account for a wilaya outside the governorate', async () => {
    const email = freshAddress();

    await post('signup', {
      email, username: `u_${uniqueId()}`, password: PASSWORD,
      governorateId: LOCATION.governorateId, wilayaId: 999_999,
    }).expect(400);

    await expect(getPrisma().user.findUnique({ where: { email } })).resolves.toBeNull();
  });
});

describe('refusals name the field and carry a stable code', () => {
  it.each(['username', 'email'] as const)('names the %s when it is taken', async (field) => {
    const existing = await signUp();
    const account = { email: freshAddress(), username: `u_${uniqueId()}`, password: PASSWORD };

    const res = await post('signup', { ...account, [field]: existing[field] }).expect(400);

    expect(res.body.code).toBe(`${field.toUpperCase()}_TAKEN`);
    expect(res.body.fieldErrors).toEqual([{ field, code: 'TAKEN' }]);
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

  it('names the code field when the verification code is wrong', async () => {
    const { email, token } = await signUp();
    const wrong = codeSentTo(email) === '000000' ? '111111' : '000000';

    const res = await post('verify-email', { code: wrong }, token).expect(400);

    expect(res.body.code).toBe('OTP_INVALID');
    expect(res.body.fieldErrors).toEqual([{ field: 'code', code: 'INCORRECT' }]);
  });
});

describe('changing the address of an unverified account', () => {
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

  it('leaves the send wait unused when the current address is sent again', async () => {
    const { email, token } = await signUp();

    const same = await post('change-email', { email }, token).expect(400);

    expect(same.body.code).toBe('EMAIL_UNCHANGED');
    await post('change-email', { email: freshAddress() }, token).expect(200);
  });

  it('makes a second change wait, and keeps the address', async () => {
    const { token } = await signUp();
    const first = freshAddress();
    await post('change-email', { email: first }, token).expect(200);

    const res = await post('change-email', { email: freshAddress() }, token).expect(429);

    expect(res.body.code).toBe('RESEND_COOLDOWN');
    await expect(getPrisma().user.findUnique({ where: { email: first } })).resolves.not.toBeNull();
  });

  it('rejects a code once the account has moved off the address it was sent to', async () => {
    const { email, token } = await signUp();
    await getPrisma().user.update({ where: { email }, data: { email: freshAddress() } });

    const res = await post('verify-email', { code: codeSentTo(email) }, token).expect(400);

    expect(res.body.code).toBe('OTP_INVALID');
  });

  it('is closed to a caller without a verification token', async () => {
    await post('change-email', { email: freshAddress() }).expect(401);
  });
});
