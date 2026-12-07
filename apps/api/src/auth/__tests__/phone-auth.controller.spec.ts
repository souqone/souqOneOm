import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PhoneAuthController } from '../phone-auth.controller';
import { PhoneAuthService } from '../phone-auth.service';

describe('PhoneAuthController (D-467 availability guard)', () => {
  let app: INestApplication;
  const mockPhoneAuthService = {
    requestOtp: jest.fn(),
    verifyOtp: jest.fn(),
  };

  const originalEnv = { ...process.env };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PhoneAuthController],
      providers: [
        {
          provide: PhoneAuthService,
          useValue: mockPhoneAuthService,
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    process.env = originalEnv;
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv };
    delete process.env.WHATSAPP_PROVIDER;
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    delete process.env.WHATSAPP_ACCESS_TOKEN;
  });

  it('(a) returns 503 PHONE_LOGIN_UNAVAILABLE on /auth/otp/request and /verify in production without WHATSAPP_PROVIDER without calling service or DTO validation', async () => {
    process.env.NODE_ENV = 'production';

    const reqRes = await request(app.getHttpServer())
      .post('/auth/otp/request')
      .send({ invalidField: true })
      .expect(503);

    expect(reqRes.body).toEqual({
      statusCode: 503,
      code: 'PHONE_LOGIN_UNAVAILABLE',
      message: expect.any(String),
    });

    const verRes = await request(app.getHttpServer())
      .post('/auth/otp/verify')
      .send({ invalidField: true })
      .expect(503);

    expect(verRes.body).toEqual({
      statusCode: 503,
      code: 'PHONE_LOGIN_UNAVAILABLE',
      message: expect.any(String),
    });

    expect(mockPhoneAuthService.requestOtp).not.toHaveBeenCalled();
    expect(mockPhoneAuthService.verifyOtp).not.toHaveBeenCalled();
  });

  it('(b) reaches PhoneAuthService in production when WHATSAPP_PROVIDER=meta with phone id and token configured', async () => {
    process.env.NODE_ENV = 'production';
    process.env.WHATSAPP_PROVIDER = 'meta';
    process.env.WHATSAPP_PHONE_NUMBER_ID = '1234567890';
    process.env.WHATSAPP_ACCESS_TOKEN = 'test-meta-token';

    mockPhoneAuthService.requestOtp.mockResolvedValueOnce({ sent: true });
    mockPhoneAuthService.verifyOtp.mockResolvedValueOnce({
      accessToken: 'at',
      refreshToken: 'rt',
    });

    await request(app.getHttpServer())
      .post('/auth/otp/request')
      .send({ phone: '+96891234567' })
      .expect(200);

    await request(app.getHttpServer())
      .post('/auth/otp/verify')
      .send({ phone: '+96891234567', code: '123456' })
      .expect(200);

    expect(mockPhoneAuthService.requestOtp).toHaveBeenCalledTimes(1);
    expect(mockPhoneAuthService.verifyOtp).toHaveBeenCalledTimes(1);
  });

  it('(c) returns 503 PHONE_LOGIN_UNAVAILABLE when WHATSAPP_PROVIDER=disabled', async () => {
    process.env.NODE_ENV = 'development';
    process.env.WHATSAPP_PROVIDER = 'disabled';

    const reqRes = await request(app.getHttpServer())
      .post('/auth/otp/request')
      .send({ phone: '+96891234567' })
      .expect(503);

    expect(reqRes.body).toEqual({
      statusCode: 503,
      code: 'PHONE_LOGIN_UNAVAILABLE',
      message: expect.any(String),
    });

    const verRes = await request(app.getHttpServer())
      .post('/auth/otp/verify')
      .send({ phone: '+96891234567', code: '123456' })
      .expect(503);

    expect(verRes.body).toEqual({
      statusCode: 503,
      code: 'PHONE_LOGIN_UNAVAILABLE',
      message: expect.any(String),
    });

    expect(mockPhoneAuthService.requestOtp).not.toHaveBeenCalled();
    expect(mockPhoneAuthService.verifyOtp).not.toHaveBeenCalled();
  });
});
