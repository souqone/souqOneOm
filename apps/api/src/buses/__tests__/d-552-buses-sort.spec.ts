import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { QueryBusListingsDto } from '../dto/query-bus-listings.dto';
import { BusesService } from '../buses.service';
import { mockStoredFiles } from '../../../test/helpers/stored-files';

describe('D-552: Buses popular sort and DTO validation', () => {
  it('validates sort against newest, price_asc, price_desc, popular and rejects unknown values', async () => {
    for (const sort of ['newest', 'price_asc', 'price_desc', 'popular']) {
      const dto = plainToInstance(QueryBusListingsDto, { sort });
      expect(await validate(dto)).toHaveLength(0);
    }

    const bad = plainToInstance(QueryBusListingsDto, { sort: 'views' });
    expect((await validate(bad)).find((e) => e.property === 'sort')).toBeDefined();
  });

  it('orders by viewCount desc then createdAt desc when sort=popular (D8 = a)', async () => {
    const prismaMock = {
      busListing: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
    };
    const redisMock = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
    };

    const service = new BusesService(
      { validateLocationPair: jest.fn() } as never,
      prismaMock as never,
      redisMock as never,
      { emit: jest.fn() } as never,
      { assertCanPublish: jest.fn() } as never,
      { assertWithinLimit: jest.fn() } as never,
      mockStoredFiles(),
    );

    await service.findAll({ sort: 'popular' });

    expect(prismaMock.busListing.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ viewCount: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      }),
    );
  });
});
