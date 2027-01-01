import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { searchSyncOutboxData } from '../search/search-documents';
import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UsersService } from './users.service';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UserBlocksService } from '../moderation/user-blocks.service';
import { PrismaService } from '../prisma/prisma.service';
import { GeoService } from '../locations/geo.service';
import { AuthTokenService } from '../auth/auth-token.service';
import { AccessTokenGate } from '../auth/access-token-gate.service';
import { AuthService } from '../auth/auth.service';
import { OwnerContentVisibilityService } from '../common/services/owner-content-visibility.service';
import { MailService } from '../mail/mail.service';
import { AppleTokenVerifierService } from '../auth/apple-token-verifier.service';
import { AppleRevocationService } from '../auth/apple-revocation.service';
import { USER_SELECT_PROFILE_PRIVATE } from '../common/constants/user-select.constant';
import * as bcrypt from 'bcryptjs';
import { invalidInput } from '../../test/helpers/invalid-input';
import { StoredFilesService } from '../stored-files/stored-files.service';
import { storedFilesOver } from '../../test/helpers/stored-files';

const mockUserBlocks = {
  getBlockStatus: jest.fn().mockResolvedValue({ blockedByMe: false, blockedByOther: false }),
};

describe('UsersService — Profile Update (PATCH /users/me)', () => {
  let service: UsersService;
  const originalEnv = process.env;

  const mockUser = {
    id: 'user-uuid-1',
    username: 'ahmed99',
    displayName: 'أحمد العماني',
    avatarUrl: 'https://lh3.googleusercontent.com/a/google-avatar-hash',
    bio: 'نبذة قديمة',
    country: 'OM',
    governorateId: 1,
    wilayaId: 101,
    governorateRef: { id: 1, nameAr: 'مسقط' },
    wilayaRef: { id: 101, nameAr: 'السيب' },
    isVerified: true,
    role: 'USER',
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-02'),
    email: 'ahmed@example.com',
    phone: '91234567',
  };

  const mockPrisma = {
    user: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    operatorListing: { findUnique: jest.fn() },
    outboxEvent: { create: jest.fn() },
    $transaction: jest.fn().mockImplementation(async (cb: any) => {
      if (typeof cb === 'function') {
        return cb(mockPrisma);
      }
      return Promise.all(cb);
    }),
  };

  const mockGeoService = {
    validateLocationPair: jest.fn().mockResolvedValue(true),
  };

  const mockAuthTokenService = {
    revokeAllRefreshTokens: jest.fn(),
    signAccessToken: jest.fn(),
    generateRefreshToken: jest.fn(),
  };

  const mockAccessTokenGate = {
    invalidate: jest.fn(),
  };

  const mockAuthService = {
    verifyGoogleIdToken: jest.fn(),
  };

  const mockVisibilityService = {
    hideAllForUser: jest.fn().mockResolvedValue({ userId: 'u1', affectedCounts: {}, totalAffected: 0 }),
    restoreAllForUser: jest.fn().mockResolvedValue({ userId: 'u1', affectedCounts: {}, totalAffected: 0 }),
  };

  const mockMailService = {
    sendDeletionRequestEmail: jest.fn().mockResolvedValue(true),
    sendDeletionCancelledEmail: jest.fn().mockResolvedValue(true),
    sendPasswordChangedEmail: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    process.env = { ...originalEnv, NODE_ENV: 'test', CLOUDINARY_CLOUD_NAME: 'souqone' };

    mockPrisma.user.findUnique.mockResolvedValue({ ...mockUser });
    mockPrisma.operatorListing.findUnique.mockResolvedValue(null);
    mockPrisma.user.update.mockImplementation(({ data }) => {
      return Promise.resolve({
        ...mockUser,
        ...data,
      });
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        { provide: StoredFilesService, useValue: storedFilesOver({}) },
        UsersService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: UserBlocksService, useValue: mockUserBlocks },
        { provide: GeoService, useValue: mockGeoService },
        { provide: AuthTokenService, useValue: mockAuthTokenService },
        { provide: AccessTokenGate, useValue: mockAccessTokenGate },
        { provide: AuthService, useValue: mockAuthService },
        { provide: OwnerContentVisibilityService, useValue: mockVisibilityService },
        { provide: MailService, useValue: mockMailService },
        { provide: AppleTokenVerifierService, useValue: { verifyIdToken: jest.fn() } },
        {
          provide: AppleRevocationService,
          useValue: {
            exchangeAndRevoke: jest.fn().mockResolvedValue(undefined),
            isRevocationConfigured: jest.fn().mockReturnValue(true),
          },
        },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe('1. Bio Clearing & Updating', () => {
    it('should set bio to null when bio is null', async () => {
      await service.updateProfile('user-uuid-1', { bio: null });

      expect(mockPrisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'user-uuid-1' },
          data: expect.objectContaining({ bio: null }),
          select: expect.objectContaining(USER_SELECT_PROFILE_PRIVATE),
        }),
      );
    });

    it('should set bio to null when bio is an empty string', async () => {
      await service.updateProfile('user-uuid-1', { bio: '' });

      expect(mockPrisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'user-uuid-1' },
          data: expect.objectContaining({ bio: null }),
        }),
      );
    });

    it('should set bio to null when bio is whitespace only', async () => {
      await service.updateProfile('user-uuid-1', { bio: '    ' });

      expect(mockPrisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'user-uuid-1' },
          data: expect.objectContaining({ bio: null }),
        }),
      );
    });

    it('should update bio when a valid trimmed string is provided', async () => {
      await service.updateProfile('user-uuid-1', { bio: '  مهندس برمجيات مهتم بالسيارات  ' });

      expect(mockPrisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ bio: 'مهندس برمجيات مهتم بالسيارات' }),
        }),
      );
    });
  });

  describe('2. Phone Clearing Prevention, Step-Up Auth & Verification Reset', () => {
    it('should throw BadRequestException (400) when phone is null', async () => {
      await expect(
        service.updateProfile('user-uuid-1', { phone: invalidInput<string>(null, 'explicit null phone') }),
      ).rejects.toThrow(new BadRequestException('رقم الهاتف مطلوب ولا يمكن حذفه'));

      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException (400) when phone is empty string', async () => {
      await expect(
        service.updateProfile('user-uuid-1', { phone: '' }),
      ).rejects.toThrow(new BadRequestException('رقم الهاتف مطلوب ولا يمكن حذفه'));

      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException (400) when phone is whitespace only', async () => {
      await expect(
        service.updateProfile('user-uuid-1', { phone: '   ' }),
      ).rejects.toThrow(new BadRequestException('رقم الهاتف مطلوب ولا يمكن حذفه'));

      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it('should normalize valid new phone to E.164 and clear verification', async () => {
      await service.updateProfile('user-uuid-1', { phone: '99887766' });

      const updateCall = mockPrisma.user.update.mock.calls[0][0];
      expect(updateCall.data).toHaveProperty('phone', '+96899887766');
      expect(updateCall.data).toHaveProperty('phoneVerifiedAt', null);
      expect(updateCall.data).toHaveProperty('phoneE164', null);
    });

    it('requires currentPassword (403 STEP_UP_REQUIRED) when verified user with password changes phone without password', async () => {
      const hashed = await bcrypt.hash('Secret123', 10);
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        ...mockUser,
        passwordHash: hashed,
        phoneVerifiedAt: new Date(),
        phoneE164: '+96891234567',
      });

      await expect(
        service.updateProfile('user-uuid-1', { phone: '99887766' }),
      ).rejects.toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            statusCode: 403,
            code: 'STEP_UP_REQUIRED',
            message: 'لتغيير رقم الهاتف الموثق، يرجى إدخال كلمة المرور الحالية',
          }),
        }),
      );

      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it('throws 403 STEP_UP_REQUIRED when verified user submits incorrect currentPassword', async () => {
      const hashed = await bcrypt.hash('Secret123', 10);
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        ...mockUser,
        passwordHash: hashed,
        phoneVerifiedAt: new Date(),
        phoneE164: '+96891234567',
      });

      await expect(
        service.updateProfile('user-uuid-1', {
          phone: '99887766',
          currentPassword: 'WrongPassword',
        }),
      ).rejects.toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            statusCode: 403,
            code: 'STEP_UP_REQUIRED',
            message: 'كلمة المرور الحالية غير صحيحة لتأكيد تغيير رقم الهاتف',
          }),
        }),
      );

      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it('succeeds with step-up when verified user submits correct currentPassword and clears verification', async () => {
      const hashed = await bcrypt.hash('Secret123', 10);
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        ...mockUser,
        passwordHash: hashed,
        phoneVerifiedAt: new Date(),
        phoneE164: '+96891234567',
      });

      const res = await service.updateProfile('user-uuid-1', {
        phone: '99887766',
        currentPassword: 'Secret123',
      });

      expect(mockPrisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            phone: '+96899887766',
            phoneVerifiedAt: null,
            phoneE164: null,
          }),
        }),
      );
      expect(res.phoneVerified).toBe(false);
    });

    it('allows Google-only verified user (no passwordHash) to change phone without step-up and clears verification', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        ...mockUser,
        googleId: 'google-sub-123',
        passwordHash: null,
        phoneVerifiedAt: new Date(),
        phoneE164: '+96891234567',
      });

      const res = await service.updateProfile('user-uuid-1', {
        phone: '99887766',
      });

      expect(mockPrisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            phone: '+96899887766',
            phoneVerifiedAt: null,
            phoneE164: null,
          }),
        }),
      );
      expect(res.phoneVerified).toBe(false);
    });

    it('should keep stored phone untouched when user submits their existing unchanged raw 8-digit phone', async () => {
      // mockUser.phone is '91234567'
      await service.updateProfile('user-uuid-1', { phone: '91234567' });

      const updateCall = mockPrisma.user.update.mock.calls[0][0];
      expect(updateCall.data.phone).toBeUndefined();
    });

    it('should keep stored phone untouched when user submits their existing phone in lenient format', async () => {
      // mockUser.phone is '91234567' -> lenient is +96891234567
      await service.updateProfile('user-uuid-1', { phone: '+96891234567' });

      const updateCall = mockPrisma.user.update.mock.calls[0][0];
      expect(updateCall.data.phone).toBeUndefined();
    });

    it('should preserve legacy foreign phone without failure if sent unchanged', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        ...mockUser,
        phone: '+971501234567',
      });

      await service.updateProfile('user-uuid-1', { phone: '+971501234567' });

      const updateCall = mockPrisma.user.update.mock.calls[0][0];
      expect(updateCall.data.phone).toBeUndefined();
    });

    it('should reject with 400 when changing phone to a disallowed country', async () => {
      await expect(
        service.updateProfile('user-uuid-1', { phone: '+971509999999' }),
      ).rejects.toThrow(new BadRequestException('رقم الهاتف غير صالح أو غير مدعوم في دولتك'));

      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it('should reject with 400 when user with null phone adds +20 in production', async () => {
      const prevEnv = process.env.NODE_ENV;
      const prevCodes = process.env.PHONE_ALLOWED_COUNTRY_CODES;
      try {
        process.env.NODE_ENV = 'production';
        delete process.env.PHONE_ALLOWED_COUNTRY_CODES;

        mockPrisma.user.findUnique.mockResolvedValueOnce({
          ...mockUser,
          phone: null,
        });

        await expect(
          service.updateProfile('user-uuid-1', { phone: '+201012345678' }),
        ).rejects.toThrow(new BadRequestException('رقم الهاتف غير صالح أو غير مدعوم في دولتك'));

        expect(mockPrisma.user.update).not.toHaveBeenCalled();
      } finally {
        process.env.NODE_ENV = prevEnv;
        if (prevCodes !== undefined) {
          process.env.PHONE_ALLOWED_COUNTRY_CODES = prevCodes;
        } else {
          delete process.env.PHONE_ALLOWED_COUNTRY_CODES;
        }
      }
    });

    it('should reject with 400 when user has invalid stored phone and sends another invalid phone', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        ...mockUser,
        phone: 'corrupt-old-phone',
      });

      await expect(
        service.updateProfile('user-uuid-1', { phone: 'invalid_phone' }),
      ).rejects.toThrow(new BadRequestException('رقم الهاتف غير صالح أو غير مدعوم في دولتك'));

      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it('should reject with 400 when user with null phone sends an invalid phone', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        ...mockUser,
        phone: null,
      });

      await expect(
        service.updateProfile('user-uuid-1', { phone: 'invalid_phone' }),
      ).rejects.toThrow(new BadRequestException('رقم الهاتف غير صالح أو غير مدعوم في دولتك'));

      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });
  });

  describe('3. Location & DisplayName Null Checks', () => {
    it('should throw BadRequestException when governorateId is null', async () => {
      await expect(
        service.updateProfile('user-uuid-1', { governorateId: invalidInput<number>(null, 'explicit null governorateId') }),
      ).rejects.toThrow(new BadRequestException('المحافظة والولاية لا يمكن حذفهما'));
    });

    it('should throw BadRequestException when wilayaId is null', async () => {
      await expect(
        service.updateProfile('user-uuid-1', { wilayaId: invalidInput<number>(null, 'explicit null wilayaId') }),
      ).rejects.toThrow(new BadRequestException('المحافظة والولاية لا يمكن حذفهما'));
    });

    it('should throw BadRequestException when displayName is null', async () => {
      await expect(
        service.updateProfile('user-uuid-1', { displayName: invalidInput<string>(null, 'explicit null displayName') }),
      ).rejects.toThrow(new BadRequestException('الاسم المعروض مطلوب ولا يمكن حذفه'));
    });

    it('should preserve validateLocationPair check for new governorateId/wilayaId', async () => {
      await service.updateProfile('user-uuid-1', { governorateId: 2, wilayaId: 201 });
      expect(mockGeoService.validateLocationPair).toHaveBeenCalledWith(2, 201);
    });
  });

  describe('4. Avatar URL Validation & Stored Avatar Compatibility', () => {
    it('should clear avatar in DB when avatarUrl is null', async () => {
      await service.updateProfile('user-uuid-1', { avatarUrl: null });

      expect(mockPrisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ avatarUrl: null }),
        }),
      );
    });

    it('should clear avatar in DB when avatarUrl is empty string', async () => {
      await service.updateProfile('user-uuid-1', { avatarUrl: '' });

      expect(mockPrisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ avatarUrl: null }),
        }),
      );
    });

    it('should reject untrusted external URL with 400', async () => {
      await expect(
        service.updateProfile('user-uuid-1', { avatarUrl: 'https://evil.com/attacker.png' }),
      ).rejects.toThrow(new BadRequestException('الرابط غير مدعوم أو غير موثوق'));

      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it('should accept local /uploads/ avatar path', async () => {
      const localAvatar = '/uploads/1729000000-user-avatar.jpg';
      await service.updateProfile('user-uuid-1', { avatarUrl: localAvatar });

      expect(mockPrisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ avatarUrl: localAvatar }),
        }),
      );
    });

    it('should accept valid Cloudinary URL matching cloud name', async () => {
      const cloudinaryUrl = 'https://res.cloudinary.com/souqone/image/upload/v12345/avatar.png';
      await service.updateProfile('user-uuid-1', { avatarUrl: cloudinaryUrl });

      expect(mockPrisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ avatarUrl: cloudinaryUrl }),
        }),
      );
    });

    it('should accept stored Google avatar when sent unchanged without domain check', async () => {
      const googleAvatar = mockUser.avatarUrl; // 'https://lh3.googleusercontent.com/a/google-avatar-hash'
      await service.updateProfile('user-uuid-1', {
        displayName: 'اسم جديد',
        avatarUrl: googleAvatar,
      });

      expect(mockPrisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            displayName: 'اسم جديد',
            avatarUrl: googleAvatar,
          }),
        }),
      );
    });
  });

  describe('5. Coordinates (Latitude & Longitude)', () => {
    it('stores null coordinates when latitude and longitude are cleared', async () => {
      await service.updateProfile('user-uuid-1', { latitude: null, longitude: null });

      expect(mockPrisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ latitude: null, longitude: null }),
        }),
      );
    });

    it('stores valid latitude and longitude', async () => {
      await service.updateProfile('user-uuid-1', { latitude: 23.588, longitude: 58.3829 });

      expect(mockPrisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ latitude: 23.588, longitude: 58.3829 }),
        }),
      );
    });
  });

  describe('6. Legacy Client Backward Compatibility', () => {
    it('should keep untouched fields unchanged when client sends undefined for optional fields', async () => {
      await service.updateProfile('user-uuid-1', {
        displayName: 'تعديل فقط',
        phone: undefined,
        bio: undefined,
        avatarUrl: undefined,
      });

      const updateData = mockPrisma.user.update.mock.calls[0][0].data;
      expect(updateData.displayName).toBe('تعديل فقط');
      expect(updateData.phone).toBeUndefined();
      expect(updateData.bio).toBeUndefined();
      expect(updateData.avatarUrl).toBeUndefined();
    });
  });

  describe('operator card in search', () => {
    beforeEach(() => mockPrisma.operatorListing.findUnique.mockResolvedValue({ id: 'operator-1' }));

    it.each([
      ['a new name', { displayName: 'اسم جديد' }],
      ['a removed photo', { avatarUrl: null }],
    ])('is synced again after %s', async (_name, change) => {
      await service.updateProfile('user-uuid-1', change);

      expect(mockPrisma.outboxEvent.create).toHaveBeenCalledWith(
        searchSyncOutboxData(ENTITY_TYPES.OPERATOR_LISTING, 'operator-1'),
      );
    });

    it('is left alone when nothing it shows changed', async () => {
      await service.updateProfile('user-uuid-1', { displayName: mockUser.displayName, bio: 'نبذة جديدة' });

      expect(mockPrisma.operatorListing.findUnique).not.toHaveBeenCalled();
      expect(mockPrisma.outboxEvent.create).not.toHaveBeenCalled();
    });

    it('writes nothing for an account without an operator listing', async () => {
      mockPrisma.operatorListing.findUnique.mockResolvedValue(null);

      await service.updateProfile('user-uuid-1', { displayName: 'اسم جديد' });

      expect(mockPrisma.outboxEvent.create).not.toHaveBeenCalled();
    });
  });

  describe('7. DTO ValidationPipe Behavior', () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    });

    it('should reject non-whitelisted sensitive field (e.g. role) with 400', async () => {
      await expect(
        pipe.transform({ role: 'ADMIN' }, { type: 'body', metatype: UpdateProfileDto }),
      ).rejects.toThrow();
    });

    it('should reject latitude out of bounds (> 90 or < -90)', async () => {
      const dtoAbove = plainToInstance(UpdateProfileDto, { latitude: 95.5 });
      const errorsAbove = await validate(dtoAbove);
      expect(errorsAbove.length).toBeGreaterThan(0);
      expect(errorsAbove[0].property).toBe('latitude');

      const dtoBelow = plainToInstance(UpdateProfileDto, { latitude: -95.5 });
      const errorsBelow = await validate(dtoBelow);
      expect(errorsBelow.length).toBeGreaterThan(0);
      expect(errorsBelow[0].property).toBe('latitude');
    });

    it('should reject longitude out of bounds (> 180 or < -180)', async () => {
      const dtoAbove = plainToInstance(UpdateProfileDto, { longitude: 185.0 });
      const errorsAbove = await validate(dtoAbove);
      expect(errorsAbove.length).toBeGreaterThan(0);
      expect(errorsAbove[0].property).toBe('longitude');

      const dtoBelow = plainToInstance(UpdateProfileDto, { longitude: -185.0 });
      const errorsBelow = await validate(dtoBelow);
      expect(errorsBelow.length).toBeGreaterThan(0);
      expect(errorsBelow[0].property).toBe('longitude');
    });

    it('should reject string latitude that cannot be a number', async () => {
      const dto = plainToInstance(UpdateProfileDto, { latitude: invalidInput<number>('not-a-number', 'non-numeric latitude string') });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors[0].property).toBe('latitude');
    });

    it('should reject bio exceeding 500 characters', async () => {
      const longBio = 'أ'.repeat(501);
      const dto = plainToInstance(UpdateProfileDto, { bio: longBio });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors[0].property).toBe('bio');
    });

    it('should accept bio up to 500 characters', async () => {
      const validBio = 'أ'.repeat(500);
      const dto = plainToInstance(UpdateProfileDto, { bio: validBio });
      const errors = await validate(dto);
      expect(errors.length).toBe(0);
    });

    it('should reject null phone in DTO validation', async () => {
      const dto = plainToInstance(UpdateProfileDto, { phone: invalidInput<string>(null, 'explicit null phone') });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors[0].property).toBe('phone');
      expect(errors[0].constraints?.isNotEmpty).toBe('رقم الهاتف مطلوب ولا يمكن حذفه');
    });

    it('should reject empty phone string in DTO validation', async () => {
      const dto = plainToInstance(UpdateProfileDto, { phone: '' });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors[0].property).toBe('phone');
      expect(errors[0].constraints?.isNotEmpty).toBe('رقم الهاتف مطلوب ولا يمكن حذفه');
    });

    it('should reject null governorateId in DTO validation', async () => {
      const dto = plainToInstance(UpdateProfileDto, { governorateId: invalidInput<number>(null, 'explicit null governorateId') });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors[0].property).toBe('governorateId');
    });

    it('should reject null wilayaId in DTO validation', async () => {
      const dto = plainToInstance(UpdateProfileDto, { wilayaId: invalidInput<number>(null, 'explicit null wilayaId') });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors[0].property).toBe('wilayaId');
    });

    it('should reject null displayName in DTO validation', async () => {
      const dto = plainToInstance(UpdateProfileDto, { displayName: invalidInput<string>(null, 'explicit null displayName') });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors[0].property).toBe('displayName');
    });
  });

  describe('Profile Role Privacy (GET /users/:id vs GET /users/me)', () => {
    it('getPublicProfile (GET /users/:id) MUST NOT select or return role', async () => {
      mockPrisma.user.findUnique.mockImplementation(async ({ select }) => {
        const result: Record<string, any> = {
          id: 'user-uuid-1',
          username: 'ahmed99',
          displayName: 'أحمد العماني',
          avatarUrl: null,
          bio: 'نبذة',
          country: 'OM',
          governorateId: 1,
          wilayaId: 101,
          governorateRef: { id: 1, nameAr: 'مسقط' },
          wilayaRef: { id: 101, nameAr: 'السيب' },
          isVerified: true,
          createdAt: new Date('2026-01-01'),
          status: 'ACTIVE',
          deletionScheduledAt: null,
          operatorListings: [],
          _count: {
            listings: 0,
            busListings: 0,
            equipmentListings: 0,
            operatorListings: 0,
            spareParts: 0,
            carServices: 0,
            driverJobs: 0,
          },
        };
        if (select?.role) {
          result.role = 'USER';
        }
        return result;
      });

      const profile = await service.getPublicProfile('user-uuid-1');

      expect(mockPrisma.user.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'user-uuid-1' },
          select: expect.not.objectContaining({ role: true }),
        }),
      );
      expect((profile as Record<string, unknown>).role).toBeUndefined();
      expect('role' in profile).toBe(false);
    });

    it('getProfile (GET /users/me) MUST select and return role for current user', async () => {
      mockPrisma.user.findUnique.mockImplementation(async ({ select }) => {
        const result: Record<string, any> = {
          id: 'user-uuid-1',
          username: 'ahmed99',
          email: 'ahmed@example.com',
          phone: '91234567',
          updatedAt: new Date(),
        };
        if (select?.role) {
          result.role = 'USER';
        }
        return result;
      });

      const profile = await service.getProfile('user-uuid-1');

      expect(mockPrisma.user.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'user-uuid-1' },
          select: expect.objectContaining({ role: true }),
        }),
      );
      expect((profile as Record<string, unknown>).role).toBe('USER');
    });
  });

  describe('Last login method protection', () => {
    it('throws 400 LAST_LOGIN_METHOD when phone-verified account without other login method tries to change phone', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'user-phone-only',
        phone: '+96891234567',
        phoneE164: '+96891234567',
        phoneVerifiedAt: new Date(),
        passwordHash: null,
        googleId: null,
      });

      await expect(
        service.updateProfile('user-phone-only', { phone: '97654321' }),
      ).rejects.toThrow(
        expect.objectContaining({
          status: 400,
          response: expect.objectContaining({
            code: 'LAST_LOGIN_METHOD',
            message:
              'لا يمكن إزالة وسيلة الدخول الأخيرة لحسابك. يرجى إضافة وسيلة دخول أخرى أولا.',
          }),
        }),
      );
    });

    it('throws 400 LAST_LOGIN_METHOD when user has password but UNVERIFIED email and no googleId', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'user-unverified-email',
        phone: '+96891234567',
        phoneE164: '+96891234567',
        phoneVerifiedAt: new Date(),
        passwordHash: '$2b$10$somehashedpassword',
        email: 'unverified@example.com',
        emailVerifiedAt: null,
        isVerified: false,
        googleId: null,
      });

      await expect(
        service.updateProfile('user-unverified-email', { phone: '97654321' }),
      ).rejects.toThrow(
        expect.objectContaining({
          status: 400,
          response: expect.objectContaining({
            code: 'LAST_LOGIN_METHOD',
            message:
              'لا يمكن إزالة وسيلة الدخول الأخيرة لحسابك. يرجى إضافة وسيلة دخول أخرى أولا.',
          }),
        }),
      );
    });

    it('throws 400 "رقم الهاتف مطلوب ولا يمكن حذفه" when attempting to clear phone (phone: null)', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'user-phone-only',
        phone: '+96891234567',
        phoneE164: '+96891234567',
        phoneVerifiedAt: new Date(),
        passwordHash: null,
        googleId: null,
      });

      await expect(
        service.updateProfile('user-phone-only', { phone: invalidInput<string>(null, 'explicit null phone') }),
      ).rejects.toThrow('رقم الهاتف مطلوب ولا يمكن حذفه');
    });

    it('allows changing phone when user has linked googleId as alternative login method', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'user-google-and-phone',
        phone: '+96891234567',
        phoneE164: '+96891234567',
        phoneVerifiedAt: new Date(),
        passwordHash: null,
        googleId: 'google-sub-id',
      });
      mockPrisma.user.update.mockResolvedValue({
        id: 'user-google-and-phone',
        displayName: 'Google User',
        phone: '+96897654321',
        phoneVerifiedAt: null,
        phoneE164: null,
      });

      const result = await service.updateProfile('user-google-and-phone', { phone: '97654321' });
      expect(result.phoneVerified).toBe(false);
      expect(mockPrisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            phone: '+96897654321',
            phoneVerifiedAt: null,
            phoneE164: null,
          }),
        }),
      );
    });

    it('changePassword throws Arabic message distinguishing phone-only from Google accounts', async () => {
      // Phone only account
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        id: 'user-phone-only',
        passwordHash: null,
        googleId: null,
      });

      await expect(
        service.changePassword('user-phone-only', {
          currentPassword: 'Password123!',
          newPassword: 'NewPassword123!',
        }),
      ).rejects.toThrow('هذا الحساب مسجل بواسطة رقم الهاتف ولا يحتوي على كلمة مرور.');

      // Google only account
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        id: 'user-google-only',
        passwordHash: null,
        googleId: 'google-sub-123',
      });

      await expect(
        service.changePassword('user-google-only', {
          currentPassword: 'Password123!',
          newPassword: 'NewPassword123!',
        }),
      ).rejects.toThrow('هذا الحساب مسجل بواسطة Google ولا يحتوي على كلمة مرور.');
    });

    it('should send password changed email with correct arguments upon successful changePassword', async () => {
      const hashed = await bcrypt.hash('CurrentPass123!', 10);
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        ...mockUser,
        passwordHash: hashed,
      });
      mockPrisma.user.update.mockResolvedValueOnce({
        ...mockUser,
        passwordHash: 'newHashed',
      });
      mockAuthTokenService.signAccessToken.mockResolvedValueOnce('new-acc-tok');
      mockAuthTokenService.generateRefreshToken.mockResolvedValueOnce('new-ref-tok');

      const res = await service.changePassword(mockUser.id, {
        currentPassword: 'CurrentPass123!',
        newPassword: 'NewPass123!456',
      });

      expect(res.message).toBe('تم تغيير كلمة المرور بنجاح');
      expect(mockMailService.sendPasswordChangedEmail).toHaveBeenCalledTimes(1);
      expect(mockMailService.sendPasswordChangedEmail).toHaveBeenCalledWith(
        mockUser.email,
        expect.any(Date),
        mockUser.displayName,
      );
    });

    it('should NOT send email if changePassword fails due to incorrect currentPassword', async () => {
      const hashed = await bcrypt.hash('CurrentPass123!', 10);
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        ...mockUser,
        passwordHash: hashed,
      });

      await expect(
        service.changePassword(mockUser.id, {
          currentPassword: 'WrongPassword!',
          newPassword: 'NewPass123!456',
        }),
      ).rejects.toThrow(BadRequestException);

      expect(mockMailService.sendPasswordChangedEmail).not.toHaveBeenCalled();
    });

    it('should not break changePassword if sendPasswordChangedEmail rejects (fail-safe)', async () => {
      const hashed = await bcrypt.hash('CurrentPass123!', 10);
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        ...mockUser,
        passwordHash: hashed,
      });
      mockPrisma.user.update.mockResolvedValueOnce({
        ...mockUser,
        passwordHash: 'newHashed',
      });
      mockMailService.sendPasswordChangedEmail.mockRejectedValueOnce(new Error('SMTP connection failure'));

      const res = await service.changePassword(mockUser.id, {
        currentPassword: 'CurrentPass123!',
        newPassword: 'NewPass123!456',
      });

      expect(res.message).toBe('تم تغيير كلمة المرور بنجاح');
    });

    it('should NOT send email if user has no email address', async () => {
      const hashed = await bcrypt.hash('CurrentPass123!', 10);
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        ...mockUser,
        email: null,
        passwordHash: hashed,
      });
      mockPrisma.user.update.mockResolvedValueOnce({
        ...mockUser,
        email: null,
        passwordHash: 'newHashed',
      });

      const res = await service.changePassword(mockUser.id, {
        currentPassword: 'CurrentPass123!',
        newPassword: 'NewPass123!456',
      });

      expect(res.message).toBe('تم تغيير كلمة المرور بنجاح');
      expect(mockMailService.sendPasswordChangedEmail).not.toHaveBeenCalled();
    });
  });

  describe('getProfile — safe auth-method flags (D-B15 / M-054)', () => {
    it.each([
      {
        label: 'password-only',
        passwordHash: '$2a$10$hash',
        googleId: null,
        appleSub: null,
        expected: { hasPassword: true, hasGoogle: false, hasApple: false },
      },
      {
        label: 'Google-only',
        passwordHash: null,
        googleId: 'google-sub-1',
        appleSub: null,
        expected: { hasPassword: false, hasGoogle: true, hasApple: false },
      },
      {
        label: 'Apple-only',
        passwordHash: null,
        googleId: null,
        appleSub: 'apple-sub-1',
        expected: { hasPassword: false, hasGoogle: false, hasApple: true },
      },
      {
        label: 'Google+Apple',
        passwordHash: null,
        googleId: 'google-sub-2',
        appleSub: 'apple-sub-2',
        expected: { hasPassword: false, hasGoogle: true, hasApple: true },
      },
      {
        label: 'password+Google',
        passwordHash: '$2a$10$hash2',
        googleId: 'google-sub-3',
        appleSub: null,
        expected: { hasPassword: true, hasGoogle: true, hasApple: false },
      },
    ])('returns safe flags for $label without leaking raw secrets', async ({ passwordHash, googleId, appleSub, expected }) => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        ...mockUser,
        phoneVerifiedAt: null,
        phoneE164: null,
        passwordHash,
        googleId,
        appleSub,
      });

      const res = await service.getProfile(mockUser.id);
      expect(res.hasPassword).toBe(expected.hasPassword);
      expect(res.hasGoogle).toBe(expected.hasGoogle);
      expect(res.hasApple).toBe(expected.hasApple);
      expect(res).not.toHaveProperty('passwordHash');
      expect(res).not.toHaveProperty('googleId');
      expect(res).not.toHaveProperty('appleSub');
    });
  });

  describe('8. Profile Contact Visibility Toggles (D-B16)', () => {
    const basePublicDbUser = {
      id: 'user-uuid-1',
      username: 'ahmed99',
      displayName: 'أحمد العماني',
      avatarUrl: null,
      bio: 'نبذة',
      country: 'OM',
      governorateId: 1,
      wilayaId: 101,
      governorateRef: { id: 1, nameAr: 'مسقط' },
      wilayaRef: { id: 101, nameAr: 'السيب' },
      isVerified: true,
      createdAt: new Date('2026-01-01'),
      phone: '91234567',
      phoneE164: '+96891234567',
      showPhoneOnProfile: false,
      showWhatsappOnProfile: false,
      status: 'ACTIVE',
      deletionScheduledAt: null,
      operatorListings: [],
      _count: {
        listings: 2,
        busListings: 0,
        equipmentListings: 1,
        operatorListings: 0,
        spareParts: 0,
        carServices: 0,
        driverJobs: 0,
      },
    };

    it('getPublicProfile omits phone and whatsapp when both toggles are false (default)', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({ ...basePublicDbUser });

      const profile = await service.getPublicProfile('user-uuid-1');

      expect(profile.totalListings).toBe(3);
      expect('phone' in profile).toBe(false);
      expect('whatsapp' in profile).toBe(false);
      expect('email' in profile).toBe(false);
      expect('phoneE164' in profile).toBe(false);
      expect('showPhoneOnProfile' in profile).toBe(false);
      expect('showWhatsappOnProfile' in profile).toBe(false);
    });

    it('getPublicProfile includes only phone (preferring phoneE164) when showPhoneOnProfile=true and showWhatsappOnProfile=false', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        ...basePublicDbUser,
        showPhoneOnProfile: true,
        showWhatsappOnProfile: false,
      });

      const profile = await service.getPublicProfile('user-uuid-1');

      expect((profile as Record<string, unknown>).phone).toBe('+96891234567');
      expect('whatsapp' in profile).toBe(false);
      expect('email' in profile).toBe(false);
      expect('phoneE164' in profile).toBe(false);
    });

    it('getPublicProfile includes only whatsapp (account phone) when showPhoneOnProfile=false and showWhatsappOnProfile=true', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        ...basePublicDbUser,
        showPhoneOnProfile: false,
        showWhatsappOnProfile: true,
      });

      const profile = await service.getPublicProfile('user-uuid-1');

      expect('phone' in profile).toBe(false);
      expect((profile as Record<string, unknown>).whatsapp).toBe('+96891234567');
      expect('email' in profile).toBe(false);
      expect('phoneE164' in profile).toBe(false);
    });

    it('getPublicProfile includes both phone and whatsapp when both toggles are true, falling back to phone when phoneE164 is null', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        ...basePublicDbUser,
        phone: '+96899887766',
        phoneE164: null,
        showPhoneOnProfile: true,
        showWhatsappOnProfile: true,
      });

      const profile = await service.getPublicProfile('user-uuid-1');

      expect((profile as Record<string, unknown>).phone).toBe('+96899887766');
      expect((profile as Record<string, unknown>).whatsapp).toBe('+96899887766');
      expect('email' in profile).toBe(false);
    });

    it('getPublicProfile omits phone and whatsapp even if flags are true when user has no phone', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        ...basePublicDbUser,
        phone: null,
        phoneE164: null,
        showPhoneOnProfile: true,
        showWhatsappOnProfile: true,
      });

      const profile = await service.getPublicProfile('user-uuid-1');

      expect('phone' in profile).toBe(false);
      expect('whatsapp' in profile).toBe(false);
    });

    const optedInDbUser = { ...basePublicDbUser, showPhoneOnProfile: true, showWhatsappOnProfile: true };

    it.each([
      ['suspended', { status: 'SUSPENDED' }],
      ['banned', { status: 'BANNED' }],
      ['deleted', { status: 'DELETED' }],
      ['scheduled for deletion', { deletionScheduledAt: new Date('2027-01-05') }],
    ])('getPublicProfile answers 404 to others when the account is %s', async (_label, state) => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({ ...optedInDbUser, ...state });

      await expect(
        service.getPublicProfile('user-uuid-1', { sub: 'viewer-9', role: 'USER' }),
      ).rejects.toMatchObject({ status: 404, message: 'المستخدم غير موجود' });
    });

    it.each([
      ['the owner', { sub: 'user-uuid-1', role: 'USER' }],
      ['an admin', { sub: 'admin-1', role: 'ADMIN' }],
      ['a moderator', { sub: 'moderator-1', role: 'MODERATOR' }],
    ])('getPublicProfile still answers %s for a hidden account, without its state fields', async (_label, viewer) => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({ ...optedInDbUser, status: 'BANNED' });

      const profile = await service.getPublicProfile('user-uuid-1', viewer);

      expect(profile.id).toBe('user-uuid-1');
      expect('status' in profile).toBe(false);
      expect('deletionScheduledAt' in profile).toBe(false);
    });

    it('getPublicProfile names the operator card, and not the row it came from', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({ ...basePublicDbUser, operatorListings: [{ id: 'op-9' }] });

      const profile = await service.getPublicProfile('user-uuid-1');

      expect(profile.operatorListingId).toBe('op-9');
      expect('operatorListings' in profile).toBe(false);
    });

    it.each([
      ['the viewer blocked them', { blockedByMe: true, blockedByOther: false }, true],
      ['they blocked the viewer', { blockedByMe: false, blockedByOther: true }, false],
    ])('getPublicProfile hides the phone when %s', async (_label, status, isBlockedByMe) => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({ ...optedInDbUser });
      mockUserBlocks.getBlockStatus.mockResolvedValueOnce(status);

      const profile = await service.getPublicProfile('user-uuid-1', { sub: 'viewer-9', role: 'USER' });

      expect(profile.isBlockedByMe).toBe(isBlockedByMe);
      expect('phone' in profile).toBe(false);
      expect('whatsapp' in profile).toBe(false);
    });

    it('updateProfile accepts showPhoneOnProfile and showWhatsappOnProfile when user has an unverified phone', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        ...mockUser,
        phone: '+96891234567',
        phoneE164: null,
        phoneVerifiedAt: null,
      });

      const res = await service.updateProfile('user-uuid-1', {
        showPhoneOnProfile: true,
        showWhatsappOnProfile: true,
      } as UpdateProfileDto);

      expect(mockPrisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'user-uuid-1' },
          data: expect.objectContaining({
            showPhoneOnProfile: true,
            showWhatsappOnProfile: true,
          }),
        }),
      );
      expect((res as Record<string, unknown>).showPhoneOnProfile).toBe(true);
      expect((res as Record<string, unknown>).showWhatsappOnProfile).toBe(true);
    });

    it('updateProfile rejects enabling showPhoneOnProfile or showWhatsappOnProfile when user has no phone (400 PROFILE_PHONE_REQUIRED)', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        ...mockUser,
        phone: null,
        phoneE164: null,
        phoneVerifiedAt: null,
      });

      await expect(
        service.updateProfile('user-uuid-1', { showPhoneOnProfile: true } as UpdateProfileDto),
      ).rejects.toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'PROFILE_PHONE_REQUIRED',
          }),
        }),
      );

      await expect(
        service.updateProfile('user-uuid-1', { showWhatsappOnProfile: true } as UpdateProfileDto),
      ).rejects.toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'PROFILE_PHONE_REQUIRED',
          }),
        }),
      );

      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it('updateProfile allows setting toggles to false even when user has no phone', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce({
        ...mockUser,
        phone: null,
        phoneE164: null,
      });

      await service.updateProfile('user-uuid-1', {
        showPhoneOnProfile: false,
        showWhatsappOnProfile: false,
      } as UpdateProfileDto);

      expect(mockPrisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'user-uuid-1' },
          data: expect.objectContaining({
            showPhoneOnProfile: false,
            showWhatsappOnProfile: false,
          }),
        }),
      );
    });

    it('UpdateProfileDto validates showPhoneOnProfile and showWhatsappOnProfile as optional booleans and rejects non-booleans or target userId injection', async () => {
      const pipe = new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      });

      const valid = await pipe.transform(
        { showPhoneOnProfile: true, showWhatsappOnProfile: false },
        { type: 'body', metatype: UpdateProfileDto },
      );
      expect(valid).toEqual({
        showPhoneOnProfile: true,
        showWhatsappOnProfile: false,
      });

      await expect(
        pipe.transform(
          { showPhoneOnProfile: 'yes' },
          { type: 'body', metatype: UpdateProfileDto },
        ),
      ).rejects.toThrow();

      await expect(
        pipe.transform(
          { showWhatsappOnProfile: 123 },
          { type: 'body', metatype: UpdateProfileDto },
        ),
      ).rejects.toThrow();

      await expect(
        pipe.transform(
          { userId: 'other-user-id', showPhoneOnProfile: true },
          { type: 'body', metatype: UpdateProfileDto },
        ),
      ).rejects.toThrow();
    });
  });
});


