import { SearchService } from './search.service';
import { createTypedMock } from '../../test/helpers/mock-factory';
import { OperatorLiveService } from '../operators/operator-live.service';

describe('M-331 FIX-1: reindexAll hiddenByModeration enforcement', () => {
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
});
