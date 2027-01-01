import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { GeoService } from '../geo.service';
import { PrismaService } from '../../prisma/prisma.service';

const mockPrisma = {
  wilaya: { findUnique: jest.fn() },
};

describe('GeoService.validateLocationPair', () => {
  let service: GeoService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [GeoService, { provide: PrismaService, useValue: mockPrisma }],
    }).compile();
    service = module.get<GeoService>(GeoService);
  });

  it('requires both ids by default', async () => {
    await expect(service.validateLocationPair(undefined, undefined)).rejects.toThrow(
      new BadRequestException('المحافظة والولاية مطلوبتان'),
    );
    expect(mockPrisma.wilaya.findUnique).not.toHaveBeenCalled();
  });

  it('accepts no location when it is optional', async () => {
    await expect(service.validateLocationPair(undefined, undefined, false)).resolves.toBeUndefined();
    expect(mockPrisma.wilaya.findUnique).not.toHaveBeenCalled();
  });

  it.each([
    [1, undefined],
    [undefined, 7],
  ])('rejects a half pair when optional (governorate %p, wilaya %p)', async (governorateId, wilayaId) => {
    await expect(service.validateLocationPair(governorateId, wilayaId, false)).rejects.toThrow(
      new BadRequestException('يجب توفير كل من المحافظة والولاية معاً'),
    );
    expect(mockPrisma.wilaya.findUnique).not.toHaveBeenCalled();
  });

  it('accepts a wilaya that belongs to the governorate', async () => {
    mockPrisma.wilaya.findUnique.mockResolvedValue({ governorateId: 1 });
    await expect(service.validateLocationPair(1, 7)).resolves.toBeUndefined();
    expect(mockPrisma.wilaya.findUnique).toHaveBeenCalledWith({
      where: { id: 7 },
      select: { governorateId: true },
    });
  });

  it('rejects a wilaya from another governorate', async () => {
    mockPrisma.wilaya.findUnique.mockResolvedValue({ governorateId: 2 });
    await expect(service.validateLocationPair(1, 7)).rejects.toThrow(
      new BadRequestException('الولاية لا تتبع للمحافظة المحددة'),
    );
  });

  it('rejects a wilaya that does not exist', async () => {
    mockPrisma.wilaya.findUnique.mockResolvedValue(null);
    await expect(service.validateLocationPair(1, 9999)).rejects.toThrow(
      new BadRequestException('الولاية لا تتبع للمحافظة المحددة'),
    );
  });
});
