import { Test, TestingModule } from '@nestjs/testing';
import { SearchSyncWorker } from './search-sync.worker';
import { PrismaService } from '../prisma/prisma.service';
import { SearchService, INDEXES } from './search.service';
import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { Job } from 'bull';
import { Logger } from '@nestjs/common';
import { partialEntity } from '../../test/helpers/dto-builders';

const mockPrisma = {
  user: { findUnique: jest.fn() },
  listing: { findUnique: jest.fn() },
  busListing: { findUnique: jest.fn() },
  equipmentListing: { findUnique: jest.fn() },
  operatorListing: { findUnique: jest.fn() },
  sparePart: { findUnique: jest.fn() },
  carService: { findUnique: jest.fn() },
  driverJob: { findUnique: jest.fn() },
};

const mockSearchService = {
  indexDocumentOrThrow: jest.fn().mockResolvedValue(undefined),
  removeDocumentOrThrow: jest.fn().mockResolvedValue(undefined),
};

describe('SearchSyncWorker', () => {
  let worker: SearchSyncWorker;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SearchSyncWorker,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: SearchService, useValue: mockSearchService },
      ],
    }).compile();

    worker = module.get<SearchSyncWorker>(SearchSyncWorker);
    jest.resetAllMocks();
    mockPrisma.user.findUnique.mockResolvedValue({ id: 'owner-1', status: 'ACTIVE' });
    
    // Silence logger during tests
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  const createJob = (entityType: string, entityId: string, action: string): Job => {
    return partialEntity<Job>({
      id: 1,
      data: { entityType, entityId, action },
    });
  };

  describe('LISTING', () => {
    it('should index document on UPSERT action', async () => {
      mockPrisma.listing.findUnique.mockResolvedValue({
        status: 'ACTIVE',
        id: '123',
        sellerId: 'owner-1',
        price: 1000,
        images: [{ url: 'image.png' }],
      });
      await worker.handleSync(createJob(ENTITY_TYPES.LISTING, '123', 'UPSERT'));
      expect(mockSearchService.indexDocumentOrThrow).toHaveBeenCalledWith(
        INDEXES.LISTINGS,
        expect.objectContaining({ id: '123', price: 1000, imageUrl: 'image.png' })
      );
    });

    it('keeps a restored listing when its old DELETE event arrives late', async () => {
      mockPrisma.listing.findUnique.mockResolvedValue({ status: 'ACTIVE', id: '123', sellerId: 'owner-1', images: [] });
      await worker.handleSync(createJob(ENTITY_TYPES.LISTING, '123', 'DELETE'));
      expect(mockSearchService.removeDocumentOrThrow).not.toHaveBeenCalled();
      expect(mockSearchService.indexDocumentOrThrow).toHaveBeenCalledWith(
        INDEXES.LISTINGS,
        expect.objectContaining({ id: '123' }),
      );
    });

    it('removes a listing that was hidden while its document was being written', async () => {
      const visible = { status: 'ACTIVE', id: '123', sellerId: 'owner-1', images: [] };
      mockPrisma.listing.findUnique
        .mockResolvedValueOnce(visible)
        .mockResolvedValue({ ...visible, hiddenByModeration: true });
      await worker.handleSync(createJob(ENTITY_TYPES.LISTING, '123', 'UPSERT'));
      expect(mockSearchService.indexDocumentOrThrow).toHaveBeenCalledTimes(1);
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.LISTINGS, '123');
    });

    it('fails, so the queue retries, when the listing changes at every read', async () => {
      let price = 0;
      mockPrisma.listing.findUnique.mockImplementation(async () => ({
        status: 'ACTIVE',
        id: '123',
        sellerId: 'owner-1',
        images: [],
        price: ++price,
      }));
      await expect(worker.handleSync(createJob(ENTITY_TYPES.LISTING, '123', 'UPSERT'))).rejects.toThrow('kept changing');
    });

    it('should remove document on DELETE action', async () => {
      await worker.handleSync(createJob(ENTITY_TYPES.LISTING, '123', 'DELETE'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.LISTINGS, '123');
    });

    it('should remove from index if entity not found in DB', async () => {
      mockPrisma.listing.findUnique.mockResolvedValue(null);
      await worker.handleSync(createJob(ENTITY_TYPES.LISTING, '123', 'UPSERT'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.LISTINGS, '123');
      expect(mockSearchService.indexDocumentOrThrow).not.toHaveBeenCalled();
    });
  });

  describe('BUS_LISTING', () => {
    it('should index document on UPSERT action', async () => {
      mockPrisma.busListing.findUnique.mockResolvedValue({
        status: 'ACTIVE',
        id: '123',
        userId: 'owner-1',
        price: 1000,
        images: [{ url: 'image.png' }],
      });
      await worker.handleSync(createJob(ENTITY_TYPES.BUS_LISTING, '123', 'UPSERT'));
      expect(mockSearchService.indexDocumentOrThrow).toHaveBeenCalledWith(
        INDEXES.BUSES,
        expect.objectContaining({ id: '123', price: 1000, imageUrl: 'image.png' })
      );
    });

    it('should remove document on DELETE action', async () => {
      await worker.handleSync(createJob(ENTITY_TYPES.BUS_LISTING, '123', 'DELETE'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.BUSES, '123');
    });

    it('should remove from index if entity not found in DB', async () => {
      mockPrisma.busListing.findUnique.mockResolvedValue(null);
      await worker.handleSync(createJob(ENTITY_TYPES.BUS_LISTING, '123', 'UPSERT'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.BUSES, '123');
    });

    it('should remove from index if bus has deletedAt (soft deleted)', async () => {
      mockPrisma.busListing.findUnique.mockResolvedValue({
        status: 'ACTIVE',
        id: '123',
        userId: 'owner-1',
        deletedAt: new Date(),
        price: 1000,
      });
      await worker.handleSync(createJob(ENTITY_TYPES.BUS_LISTING, '123', 'UPSERT'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.BUSES, '123');
      expect(mockSearchService.indexDocumentOrThrow).not.toHaveBeenCalled();
    });
  });

  describe('EQUIPMENT_LISTING', () => {
    it('should index document on UPSERT action', async () => {
      mockPrisma.equipmentListing.findUnique.mockResolvedValue({
        status: 'ACTIVE',
        id: '123',
        userId: 'owner-1',
        price: 1000,
        images: [{ url: 'image.png' }],
      });
      await worker.handleSync(createJob(ENTITY_TYPES.EQUIPMENT_LISTING, '123', 'UPSERT'));
      expect(mockSearchService.indexDocumentOrThrow).toHaveBeenCalledWith(
        INDEXES.EQUIPMENT,
        expect.objectContaining({ id: '123', price: 1000, imageUrl: 'image.png' })
      );
    });

    it('should remove document on DELETE action', async () => {
      await worker.handleSync(createJob(ENTITY_TYPES.EQUIPMENT_LISTING, '123', 'DELETE'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.EQUIPMENT, '123');
    });

    it('should remove from index if entity not found in DB', async () => {
      mockPrisma.equipmentListing.findUnique.mockResolvedValue(null);
      await worker.handleSync(createJob(ENTITY_TYPES.EQUIPMENT_LISTING, '123', 'UPSERT'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.EQUIPMENT, '123');
    });
  });

  describe('OPERATOR_LISTING', () => {
    it('should index document on UPSERT action', async () => {
      mockPrisma.operatorListing.findUnique.mockResolvedValue({
        status: 'ACTIVE',
        id: '123',
        userId: 'owner-1',
        dailyRate: 1000,
        operatorType: 'DRIVER',
        specializations: [],
        equipmentTypes: [],
        user: { displayName: 'سالم' },
      });
      await worker.handleSync(createJob(ENTITY_TYPES.OPERATOR_LISTING, '123', 'UPSERT'));
      expect(mockSearchService.indexDocumentOrThrow).toHaveBeenCalledWith(
        INDEXES.OPERATORS,
        expect.objectContaining({ id: '123', dailyRate: 1000 })
      );
    });

    it('should remove document on DELETE action', async () => {
      await worker.handleSync(createJob(ENTITY_TYPES.OPERATOR_LISTING, '123', 'DELETE'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.OPERATORS, '123');
    });

    it('should remove from index if entity not found in DB', async () => {
      mockPrisma.operatorListing.findUnique.mockResolvedValue(null);
      await worker.handleSync(createJob(ENTITY_TYPES.OPERATOR_LISTING, '123', 'UPSERT'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.OPERATORS, '123');
    });
  });

  describe('SPARE_PART', () => {
    it('should index document on UPSERT action', async () => {
      mockPrisma.sparePart.findUnique.mockResolvedValue({
        status: 'ACTIVE',
        id: '123',
        sellerId: 'owner-1',
        price: 1000,
        images: [{ url: 'image.png' }],
      });
      await worker.handleSync(createJob(ENTITY_TYPES.SPARE_PART, '123', 'UPSERT'));
      expect(mockSearchService.indexDocumentOrThrow).toHaveBeenCalledWith(
        INDEXES.PARTS,
        expect.objectContaining({ id: '123', price: 1000, imageUrl: 'image.png' })
      );
    });

    it('should remove document on DELETE action', async () => {
      await worker.handleSync(createJob(ENTITY_TYPES.SPARE_PART, '123', 'DELETE'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.PARTS, '123');
    });

    it('should remove from index if entity not found in DB', async () => {
      mockPrisma.sparePart.findUnique.mockResolvedValue(null);
      await worker.handleSync(createJob(ENTITY_TYPES.SPARE_PART, '123', 'UPSERT'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.PARTS, '123');
    });
  });

  describe('CAR_SERVICE', () => {
    it('should index document on UPSERT action', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue({
        status: 'ACTIVE',
        id: '123',
        userId: 'owner-1',
        priceFrom: 1000,
        images: [{ url: 'image.png' }],
      });
      await worker.handleSync(createJob(ENTITY_TYPES.CAR_SERVICE, '123', 'UPSERT'));
      expect(mockSearchService.indexDocumentOrThrow).toHaveBeenCalledWith(
        INDEXES.SERVICES,
        expect.objectContaining({ id: '123', priceFrom: 1000, imageUrl: 'image.png' })
      );
    });

    it('should remove document on DELETE action', async () => {
      await worker.handleSync(createJob(ENTITY_TYPES.CAR_SERVICE, '123', 'DELETE'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.SERVICES, '123');
    });

    it('should remove from index if entity not found in DB', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue(null);
      await worker.handleSync(createJob(ENTITY_TYPES.CAR_SERVICE, '123', 'UPSERT'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.SERVICES, '123');
    });
  });

  describe('JOB', () => {
    it('should index document on UPSERT action', async () => {
      mockPrisma.driverJob.findUnique.mockResolvedValue({
        status: 'ACTIVE',
        id: '123',
        userId: 'owner-1',
        salary: 1000,
      });
      await worker.handleSync(createJob(ENTITY_TYPES.JOB, '123', 'UPSERT'));
      expect(mockSearchService.indexDocumentOrThrow).toHaveBeenCalledWith(
        INDEXES.JOBS,
        expect.objectContaining({ id: '123', salary: 1000 })
      );
    });

    it('should remove document on DELETE action', async () => {
      await worker.handleSync(createJob(ENTITY_TYPES.JOB, '123', 'DELETE'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.JOBS, '123');
    });

    it('should remove from index if entity not found in DB', async () => {
      mockPrisma.driverJob.findUnique.mockResolvedValue(null);
      await worker.handleSync(createJob(ENTITY_TYPES.JOB, '123', 'UPSERT'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.JOBS, '123');
    });
  });

  describe('unknown entityType', () => {
    it('should log warning and NOT call indexDocument or removeDocument', async () => {
      await worker.handleSync(createJob('UNKNOWN_TYPE', '123', 'UPSERT'));
      expect(mockSearchService.indexDocumentOrThrow).not.toHaveBeenCalled();
      expect(mockSearchService.removeDocumentOrThrow).not.toHaveBeenCalled();
      expect(Logger.prototype.warn).toHaveBeenCalled();
    });

    it('should NOT throw an error', async () => {
      await expect(worker.handleSync(createJob('UNKNOWN_TYPE', '123', 'DELETE'))).resolves.not.toThrow();
    });
  });

  describe('hiddenByOwnerStatus handling on UPSERT', () => {
    it('should delete document and skip indexing for LISTING if hiddenByOwnerStatus is true', async () => {
      mockPrisma.listing.findUnique.mockResolvedValue({
        status: 'ACTIVE',
        id: 'car-hidden',
        hiddenByOwnerStatus: true,
      });
      await worker.handleSync(createJob(ENTITY_TYPES.LISTING, 'car-hidden', 'UPSERT'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.LISTINGS, 'car-hidden');
      expect(mockSearchService.indexDocumentOrThrow).not.toHaveBeenCalled();
    });

    it('should delete document and skip indexing for BUS_LISTING if hiddenByOwnerStatus is true', async () => {
      mockPrisma.busListing.findUnique.mockResolvedValue({
        status: 'ACTIVE',
        id: 'bus-hidden',
        hiddenByOwnerStatus: true,
      });
      await worker.handleSync(createJob(ENTITY_TYPES.BUS_LISTING, 'bus-hidden', 'UPSERT'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.BUSES, 'bus-hidden');
      expect(mockSearchService.indexDocumentOrThrow).not.toHaveBeenCalled();
    });

    it('should delete document and skip indexing for EQUIPMENT_LISTING if hiddenByOwnerStatus is true', async () => {
      mockPrisma.equipmentListing.findUnique.mockResolvedValue({
        status: 'ACTIVE',
        id: 'eq-hidden',
        hiddenByOwnerStatus: true,
      });
      await worker.handleSync(createJob(ENTITY_TYPES.EQUIPMENT_LISTING, 'eq-hidden', 'UPSERT'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.EQUIPMENT, 'eq-hidden');
      expect(mockSearchService.indexDocumentOrThrow).not.toHaveBeenCalled();
    });

    it('should delete document and skip indexing for OPERATOR_LISTING if hiddenByOwnerStatus is true', async () => {
      mockPrisma.operatorListing.findUnique.mockResolvedValue({
        status: 'ACTIVE',
        id: 'op-hidden',
        hiddenByOwnerStatus: true,
      });
      await worker.handleSync(createJob(ENTITY_TYPES.OPERATOR_LISTING, 'op-hidden', 'UPSERT'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.OPERATORS, 'op-hidden');
      expect(mockSearchService.indexDocumentOrThrow).not.toHaveBeenCalled();
    });

    it('should delete document and skip indexing for SPARE_PART if hiddenByOwnerStatus is true', async () => {
      mockPrisma.sparePart.findUnique.mockResolvedValue({
        status: 'ACTIVE',
        id: 'part-hidden',
        hiddenByOwnerStatus: true,
      });
      await worker.handleSync(createJob(ENTITY_TYPES.SPARE_PART, 'part-hidden', 'UPSERT'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.PARTS, 'part-hidden');
      expect(mockSearchService.indexDocumentOrThrow).not.toHaveBeenCalled();
    });

    it('should delete document and skip indexing for CAR_SERVICE if hiddenByOwnerStatus is true', async () => {
      mockPrisma.carService.findUnique.mockResolvedValue({
        status: 'ACTIVE',
        id: 'srv-hidden',
        hiddenByOwnerStatus: true,
      });
      await worker.handleSync(createJob(ENTITY_TYPES.CAR_SERVICE, 'srv-hidden', 'UPSERT'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.SERVICES, 'srv-hidden');
      expect(mockSearchService.indexDocumentOrThrow).not.toHaveBeenCalled();
    });

    it('should delete document and skip indexing for JOB if hiddenByOwnerStatus is true', async () => {
      mockPrisma.driverJob.findUnique.mockResolvedValue({
        status: 'ACTIVE',
        id: 'job-hidden',
        hiddenByOwnerStatus: true,
      });
      await worker.handleSync(createJob(ENTITY_TYPES.JOB, 'job-hidden', 'UPSERT'));
      expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(INDEXES.JOBS, 'job-hidden');
      expect(mockSearchService.indexDocumentOrThrow).not.toHaveBeenCalled();
    });
  });

  describe('Owner status gate across all 7 entities', () => {
    const testCases = [
      {
        entityType: ENTITY_TYPES.LISTING,
        delegate: 'listing',
        index: INDEXES.LISTINGS,
        ownerField: 'sellerId',
        sampleData: { id: 'test-1', price: 1000, images: [] },
      },
      {
        entityType: ENTITY_TYPES.BUS_LISTING,
        delegate: 'busListing',
        index: INDEXES.BUSES,
        ownerField: 'userId',
        sampleData: { id: 'test-1', price: 1000, images: [] },
      },
      {
        entityType: ENTITY_TYPES.EQUIPMENT_LISTING,
        delegate: 'equipmentListing',
        index: INDEXES.EQUIPMENT,
        ownerField: 'userId',
        sampleData: { id: 'test-1', price: 1000, images: [] },
      },
      {
        entityType: ENTITY_TYPES.OPERATOR_LISTING,
        delegate: 'operatorListing',
        index: INDEXES.OPERATORS,
        ownerField: 'userId',
        sampleData: { id: 'test-1', dailyRate: 1000, operatorType: 'DRIVER', specializations: [], equipmentTypes: [], user: { displayName: 'سالم' } },
      },
      {
        entityType: ENTITY_TYPES.SPARE_PART,
        delegate: 'sparePart',
        index: INDEXES.PARTS,
        ownerField: 'sellerId',
        sampleData: { id: 'test-1', price: 1000, images: [] },
      },
      {
        entityType: ENTITY_TYPES.CAR_SERVICE,
        delegate: 'carService',
        index: INDEXES.SERVICES,
        ownerField: 'userId',
        sampleData: { id: 'test-1', priceFrom: 1000, images: [] },
      },
      {
        entityType: ENTITY_TYPES.JOB,
        delegate: 'driverJob',
        index: INDEXES.JOBS,
        ownerField: 'userId',
        sampleData: { id: 'test-1', salary: 1000 },
      },
    ];

    describe.each(testCases)(
      'for entity $entityType',
      ({ entityType, delegate, index, ownerField, sampleData }) => {
        it('should index document when owner is ACTIVE', async () => {
          (mockPrisma[delegate as keyof typeof mockPrisma] as { findUnique: jest.Mock }).findUnique.mockResolvedValue({
        status: 'ACTIVE',
            ...sampleData,
            [ownerField]: 'owner-active',
          });
          mockPrisma.user.findUnique.mockResolvedValue({ id: 'owner-active', status: 'ACTIVE' });

          await worker.handleSync(createJob(entityType, 'test-1', 'UPSERT'));

          expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({
            where: { id: 'owner-active' },
            select: { status: true },
          });
          expect(mockSearchService.indexDocumentOrThrow).toHaveBeenCalledWith(
            index,
            expect.objectContaining({ id: 'test-1' }),
          );
          expect(mockSearchService.removeDocumentOrThrow).not.toHaveBeenCalled();
        });

        it('should remove document and NOT index when owner is BANNED', async () => {
          (mockPrisma[delegate as keyof typeof mockPrisma] as { findUnique: jest.Mock }).findUnique.mockResolvedValue({
        status: 'ACTIVE',
            ...sampleData,
            [ownerField]: 'owner-banned',
          });
          mockPrisma.user.findUnique.mockResolvedValue({ id: 'owner-banned', status: 'BANNED' });

          await worker.handleSync(createJob(entityType, 'test-1', 'UPSERT'));

          expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(index, 'test-1');
          expect(mockSearchService.indexDocumentOrThrow).not.toHaveBeenCalled();
        });

        it('should remove document and NOT index when owner is SUSPENDED', async () => {
          (mockPrisma[delegate as keyof typeof mockPrisma] as { findUnique: jest.Mock }).findUnique.mockResolvedValue({
        status: 'ACTIVE',
            ...sampleData,
            [ownerField]: 'owner-suspended',
          });
          mockPrisma.user.findUnique.mockResolvedValue({ id: 'owner-suspended', status: 'SUSPENDED' });

          await worker.handleSync(createJob(entityType, 'test-1', 'UPSERT'));

          expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(index, 'test-1');
          expect(mockSearchService.indexDocumentOrThrow).not.toHaveBeenCalled();
        });

        it('should remove document and NOT index when owner is not found (null)', async () => {
          (mockPrisma[delegate as keyof typeof mockPrisma] as { findUnique: jest.Mock }).findUnique.mockResolvedValue({
        status: 'ACTIVE',
            ...sampleData,
            [ownerField]: 'owner-missing',
          });
          mockPrisma.user.findUnique.mockResolvedValue(null);

          await worker.handleSync(createJob(entityType, 'test-1', 'UPSERT'));

          expect(mockSearchService.removeDocumentOrThrow).toHaveBeenCalledWith(index, 'test-1');
          expect(mockSearchService.indexDocumentOrThrow).not.toHaveBeenCalled();
        });
      },
    );
  });
});
