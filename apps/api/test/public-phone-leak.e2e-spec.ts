import request from 'supertest';
import {
  createTestApp,
  closeTestApp,
  getApp,
  getPrisma,
  registerUser,
} from './setup';

beforeAll(async () => {
  await createTestApp();
});

afterAll(async () => {
  await closeTestApp();
});

function assertNoContactPhoneLeaks(data: unknown, path = '$'): void {
  if (data === null || data === undefined) return;

  if (Array.isArray(data)) {
    data.forEach((item, index) => assertNoContactPhoneLeaks(item, `${path}[${index}]`));
    return;
  }

  if (typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    expect({ path, phone: obj.phone }).toEqual({ path, phone: undefined });
    expect({ path, contactPhone: obj.contactPhone }).toEqual({ path, contactPhone: undefined });
    expect({ path, whatsapp: obj.whatsapp }).toEqual({ path, whatsapp: undefined });
    expect({ path, phoneE164: obj.phoneE164 }).toEqual({ path, phoneE164: undefined });
    expect({ path, passwordHash: obj.passwordHash }).toEqual({ path, passwordHash: undefined });

    for (const [key, value] of Object.entries(obj)) {
      if (typeof value === 'object' && value !== null) {
        assertNoContactPhoneLeaks(value, `${path}.${key}`);
      }
    }
  }
}

describe('Public Phone Leak Prevention & Authorized Disclosure (E2E Contract)', () => {
  describe('Public Browsing Endpoints (Must NEVER leak phone or contact numbers)', () => {
    const publicEndpoints = [
      '/api/equipment',
      '/api/parts',
      '/api/services',
      '/api/jobs',
      '/api/jobs/drivers',
      '/api/transport/carriers',
      '/api/buses',
      '/api/cars/brands',
    ];

    for (const endpoint of publicEndpoints) {
      it(`GET ${endpoint} response must not contain phone, contactPhone, whatsapp, or phoneE164 at any depth`, async () => {
        const res = await request(getApp().getHttpServer())
          .get(endpoint)
          .expect((r) => {
            // Allow 200 or other valid status if empty
            expect([200, 304]).toContain(r.status);
          });

        assertNoContactPhoneLeaks(res.body);
      });
    }
  });

  describe('Authorized Endpoints (Must disclose user.phone exclusively to authorized callers)', () => {
    it('GET /api/users/me returns authenticated user phone', async () => {
      const { accessToken, user } = await registerUser();

      // Seed a phone for the user
      await getPrisma().user.update({
        where: { id: user.id },
        data: { phone: '+96891234567' },
      });

      const res = await request(getApp().getHttpServer())
        .get('/api/users/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(res.body.phone).toBe('+96891234567');
      expect(res.body.contactPhone).toBeUndefined();
      expect(res.body.whatsapp).toBeUndefined();
      expect(res.body.passwordHash).toBeUndefined();
    });

    it('GET /api/users/:id (Public profile) strips phone', async () => {
      const { user } = await registerUser();

      await getPrisma().user.update({
        where: { id: user.id },
        data: { phone: '+96891234567' },
      });

      const res = await request(getApp().getHttpServer())
        .get(`/api/users/${user.id}`)
        .expect(200);

      expect(res.body.phone).toBeUndefined();
      expect(res.body.contactPhone).toBeUndefined();
      expect(res.body.whatsapp).toBeUndefined();
    });

    it('GET /api/users/:id returns phone and whatsapp ONLY when seller opts in via PATCH /api/users/me (D-B16)', async () => {
      const { accessToken, user } = await registerUser();

      await getPrisma().user.update({
        where: { id: user.id },
        data: { phone: '+96891234567', phoneE164: '+96891234567' },
      });

      await request(getApp().getHttpServer())
        .patch('/api/users/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ showPhoneOnProfile: true, showWhatsappOnProfile: true })
        .expect(200);

      const res = await request(getApp().getHttpServer())
        .get(`/api/users/${user.id}`)
        .expect(200);

      expect(res.body.phone).toBe('+96891234567');
      expect(res.body.whatsapp).toBe('+96891234567');
      expect(res.body.email).toBeUndefined();
      expect(res.body.phoneE164).toBeUndefined();
      expect(res.body.passwordHash).toBeUndefined();
    });

    it.each([
      ['banned', '+96892000001', { status: 'BANNED' as const }],
      ['waiting for deletion', '+96892000002', { deletionScheduledAt: new Date('2027-01-05') }],
    ])('GET /api/users/:id answers 404 with no contact once an opted-in account is %s', async (_label, phone, hiddenState) => {
      const { user } = await registerUser();
      const prisma = getPrisma();
      const server = getApp().getHttpServer();
      await prisma.user.update({
        where: { id: user.id },
        data: {
          phone,
          phoneE164: phone,
          showPhoneOnProfile: true,
          showWhatsappOnProfile: true,
        },
      });
      await request(server).get(`/api/users/${user.id}`).expect(200);

      await prisma.user.update({ where: { id: user.id }, data: hiddenState });
      const res = await request(server).get(`/api/users/${user.id}`).expect(404);

      expect(res.body.message).toBe('المستخدم غير موجود');
      expect(res.body.phone).toBeUndefined();
      expect(res.body.whatsapp).toBeUndefined();
    });
  });
});
