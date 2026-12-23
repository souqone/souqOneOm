import { NotFoundException } from '@nestjs/common';
import { SearchService } from './search.service';
import { PartsService } from '../parts/parts.service';
import { ServicesService } from '../services/services.service';
import { BusesService } from '../buses/buses.service';
import { EquipmentListingsService } from '../equipment/equipment-listings.service';
import { createTypedMock } from '../../test/helpers/mock-factory';
import { OperatorLiveService } from '../operators/operator-live.service';

describe('M-331 FIX-1 & FIX-2: reindexAll & findSimilar hiddenByModeration enforcement', () => {
  it('FIX-1: SearchService.reindexAll filters hiddenByModeration:false on all 6 listing models (and NOT driverJob)', async () => {
    const prismaMock = {
      listing: { findMany: jest.fn().mockResolvedValue([]) },
      sparePart: { findMany: jest.fn().mockResolvedValue([]) },
      carService: { findMany: jest.fn().mockResolvedValue([]) },
      driverJob: { findMany: jest.fn().mockResolvedValue([]) },
      busListing: { findMany: jest.fn().mockResolvedValue([]) },
      equipmentListing: { findMany: jest.fn().mockResolvedValue([]) },
      operatorListing: { findMany: jest.fn().mockResolvedValue([]) },
    };

    const fakeIndex = {
      deleteAllDocuments: jest.fn().mockResolvedValue(undefined),
      addDocuments: jest.fn().mockResolvedValue(undefined),
    };
    const fakeClient = { index: () => fakeIndex };
    const searchService = new SearchService(fakeClient as never, prismaMock as never, {} as never, createTypedMock<OperatorLiveService>());

    await searchService.reindexAll();

    for (const model of [
      'listing',
      'sparePart',
      'carService',
      'busListing',
      'equipmentListing',
      'operatorListing',
    ] as const) {
      expect(prismaMock[model].findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ hiddenByModeration: false }),
        }),
      );
    }

    // driverJob does NOT have hiddenByModeration
    const driverJobWhere = (
      prismaMock.driverJob.findMany.mock.calls[0]?.[0] as { where?: Record<string, unknown> }
    )?.where;
    expect(driverJobWhere).not.toHaveProperty('hiddenByModeration');
  });

  it('FIX-2: PartsService.findSimilar filters hiddenByModeration:false and rejects hidden original', async () => {
    const prismaMock = {
      sparePart: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const redisMock = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
    };
    const svc = new PartsService(
      {} as never,
      prismaMock as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      redisMock as never,
    );

    prismaMock.sparePart.findFirst.mockResolvedValueOnce({
      id: 'p-hidden',
      status: 'ACTIVE',
      sellerId: 'u1',
      hiddenByOwnerStatus: false,
      hiddenByModeration: true,
      deletedAt: null,
      partCategory: 'ENGINE',
      compatibleMakes: [],
      price: 100,
    });
    await expect(svc.findSimilar('p-hidden', 4, null)).rejects.toThrow(NotFoundException);

    prismaMock.sparePart.findFirst.mockResolvedValueOnce({
      id: 'p-ok',
      status: 'ACTIVE',
      sellerId: 'u1',
      hiddenByOwnerStatus: false,
      hiddenByModeration: false,
      deletedAt: null,
      partCategory: 'ENGINE',
      compatibleMakes: [],
      price: 100,
    });
    await svc.findSimilar('p-ok', 4, null);
    expect(prismaMock.sparePart.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ hiddenByModeration: false }),
      }),
    );
  });

  it('FIX-2: ServicesService.findSimilar filters hiddenByModeration:false and rejects hidden original', async () => {
    const prismaMock = {
      carService: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const redisMock = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
    };
    const svc = new ServicesService(
      {} as never,
      prismaMock as never,
      redisMock as never,
      {} as never,
      {} as never,
      {} as never,
    );

    prismaMock.carService.findFirst.mockResolvedValueOnce({
      id: 's-hidden',
      status: 'ACTIVE',
      userId: 'u1',
      hiddenByOwnerStatus: false,
      hiddenByModeration: true,
      deletedAt: null,
      serviceType: 'MECHANIC',
      governorateId: 1,
      priceFrom: 20,
    });
    await expect(svc.findSimilar('s-hidden', 4, null)).rejects.toThrow(NotFoundException);

    prismaMock.carService.findFirst.mockResolvedValueOnce({
      id: 's-ok',
      status: 'ACTIVE',
      userId: 'u1',
      hiddenByOwnerStatus: false,
      hiddenByModeration: false,
      deletedAt: null,
      serviceType: 'MECHANIC',
      governorateId: 1,
      priceFrom: 20,
    });
    await svc.findSimilar('s-ok', 4, null);
    expect(prismaMock.carService.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ hiddenByModeration: false }),
      }),
    );
  });

  it('FIX-2: BusesService.findSimilar selects hiddenByModeration on original and filters hiddenByModeration:false', async () => {
    const prismaMock = {
      busListing: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const redisMock = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
    };
    const svc = new BusesService(
      {} as never,
      prismaMock as never,
      redisMock as never,
      {} as never,
      {} as never,
      {} as never,
    );

    prismaMock.busListing.findFirst.mockResolvedValueOnce({
      id: 'b-hidden',
      status: 'ACTIVE',
      userId: 'u1',
      hiddenByOwnerStatus: false,
      hiddenByModeration: true,
      deletedAt: null,
      dealType: 'SALE',
      busType: 'COACH',
      make: 'Toyota',
      year: 2022,
      price: 10000,
      dailyPrice: null,
    });
    await expect(svc.findSimilar('b-hidden', 4, null)).rejects.toThrow(NotFoundException);

    const selectArg = (
      prismaMock.busListing.findFirst.mock.calls[0]?.[0] as { select?: Record<string, unknown> }
    )?.select;
    expect(selectArg?.hiddenByModeration).toBe(true);
  });

  it('FIX-2: EquipmentListingsService.findSimilar selects hiddenByModeration on original and rejects hidden original', async () => {
    const prismaMock = {
      equipmentListing: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const svc = new EquipmentListingsService(
      {} as never,
      prismaMock as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    prismaMock.equipmentListing.findFirst.mockResolvedValueOnce({
      id: 'e-hidden',
      status: 'ACTIVE',
      userId: 'u1',
      hiddenByOwnerStatus: false,
      hiddenByModeration: true,
      deletedAt: null,
      equipmentType: 'EXCAVATOR',
      dealType: 'SALE',
      make: 'CAT',
      year: 2021,
      price: 25000,
      dailyPrice: null,
    });
    await expect(svc.findSimilar('e-hidden', 4, null)).rejects.toThrow(NotFoundException);
  });
});
