import { Test, TestingModule } from '@nestjs/testing';
import { EmployerProfileService } from '../employer-profile.service';
import { PrismaService } from '../../prisma/prisma.service';
import { NotFoundException, ConflictException } from '@nestjs/common';
import { GeoService } from '../../locations/geo.service';
import { SellerContactGate } from '../../common/services/seller-contact-gate.service';
import { partialDto } from '../../../test/helpers/dto-builders';
import { invalidInput } from '../../../test/helpers/invalid-input';

const mockGeoService = {
  validateLocationPair: jest.fn(),
};

const mockPrisma = {
  employerProfile: {
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
};

describe('EmployerProfileService', () => {
  let service: EmployerProfileService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EmployerProfileService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: GeoService, useValue: mockGeoService },
        { provide: SellerContactGate, useValue: { assertCanPublish: jest.fn().mockResolvedValue(undefined) } },
      ],
    }).compile();
    service = module.get<EmployerProfileService>(EmployerProfileService);
  });

  describe('create', () => {
    it('should create an employer profile', async () => {
      mockPrisma.employerProfile.findUnique.mockResolvedValue(null);
      mockPrisma.employerProfile.create.mockResolvedValue({
        id: 'ep1',
        userId: 'user1',
        companyName: 'Test Co',
        governorate: 'Muscat',
      });

      const result = await service.create('user1', invalidInput<Parameters<EmployerProfileService['create']>[1]>({
        companyName: 'Test Co',
        governorate: 'Muscat',
      }, 'legacy governorate string field'));

      expect(result.id).toBe('ep1');
    });

    it('should throw ConflictException if profile exists', async () => {
      mockPrisma.employerProfile.findUnique.mockResolvedValue({ id: 'existing' });

      await expect(
        service.create('user1', invalidInput<Parameters<EmployerProfileService['create']>[1]>({ governorate: 'Muscat' }, 'legacy governorate string field')),
      ).rejects.toThrow(ConflictException);
    });

    it('should fail on create if wilaya mismatch (RED)', async () => {
      mockPrisma.employerProfile.findUnique.mockResolvedValue(null);
      mockGeoService.validateLocationPair.mockRejectedValueOnce(new Error('Mismatch'));
      const dto = partialDto<Parameters<EmployerProfileService['create']>[1]>({ governorateId: 1, wilayaId: 10 });
      await expect(service.create('user1', dto)).rejects.toThrow('Mismatch');
    });
  });

  describe('getMyProfile', () => {
    it('should return profile', async () => {
      mockPrisma.employerProfile.findUnique.mockResolvedValue({ id: 'ep1', userId: 'user1' });

      const result = await service.getMyProfile('user1');
      expect(result.id).toBe('ep1');
    });

    it('should throw NotFoundException if no profile', async () => {
      mockPrisma.employerProfile.findUnique.mockResolvedValue(null);

      await expect(service.getMyProfile('user1')).rejects.toThrow(NotFoundException);
    });
  });

  describe('update', () => {
    it('should update profile', async () => {
      mockPrisma.employerProfile.findUnique.mockResolvedValue({ id: 'ep1', userId: 'user1' });
      mockPrisma.employerProfile.update.mockResolvedValue({
        id: 'ep1',
        companyName: 'Updated Co',
      });

      const result = await service.update('user1', partialDto<Parameters<EmployerProfileService['update']>[1]>({ companyName: 'Updated Co' }));
      expect(result.companyName).toBe('Updated Co');
    });

    it('should throw NotFoundException if no profile', async () => {
      mockPrisma.employerProfile.findUnique.mockResolvedValue(null);

      await expect(
        service.update('user1', partialDto<Parameters<EmployerProfileService['update']>[1]>({ companyName: 'X' })),
      ).rejects.toThrow(NotFoundException);
    });

    it('should fail on update if wilaya mismatch (RED)', async () => {
      mockPrisma.employerProfile.findUnique.mockResolvedValue({ id: 'ep1', userId: 'user1' });
      mockGeoService.validateLocationPair.mockRejectedValueOnce(new Error('Mismatch'));
      const dto = partialDto<Parameters<EmployerProfileService['update']>[1]>({ governorateId: 1, wilayaId: 10 });
      await expect(service.update('user1', dto)).rejects.toThrow('Mismatch');
    });
  });

  describe('findOne', () => {
    it('should return profile by id', async () => {
      mockPrisma.employerProfile.findUnique.mockResolvedValue({ id: 'ep1' });

      const result = await service.findOne('ep1');
      expect(result.id).toBe('ep1');
    });

    it('should throw NotFoundException for non-existent profile', async () => {
      mockPrisma.employerProfile.findUnique.mockResolvedValue(null);

      await expect(service.findOne('nonexistent')).rejects.toThrow(NotFoundException);
    });
  });
});
