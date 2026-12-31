import { ServicesService } from '../services.service';
import { mockStoredFiles } from '../../../test/helpers/stored-files';

describe('D-552: Services isOpenNow overnight support', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('builds a Prisma OR filter covering same-day and overnight (past-midnight) windows using Asia/Muscat time', async () => {
    // 2026-12-14T21:30:00Z = 2026-12-15 01:30 Asia/Muscat (Tuesday = الثلاثاء, previous day = الاثنين)
    jest.useFakeTimers().setSystemTime(new Date('2026-12-14T21:30:00.000Z'));

    const closeFieldRef = { name: 'workingHoursClose', modelName: 'CarService' };
    const prismaMock = {
      carService: {
        fields: { workingHoursClose: closeFieldRef },
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
    };

    const redisMock = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
    };

    const service = new ServicesService(
      { validateLocationPair: jest.fn() } as never,
      prismaMock as never,
      redisMock as never,
      { emit: jest.fn() } as never,
      { assertCanPublish: jest.fn() } as never,
      { assertWithinLimit: jest.fn() } as never,
      mockStoredFiles(),
    );

    await service.findAll({ isOpenNow: true });

    expect(prismaMock.carService.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            {
              OR: [
                {
                  workingDays: { has: 'الثلاثاء' },
                  workingHoursOpen: { lte: '01:30' },
                  workingHoursClose: { gt: '01:30' },
                },
                {
                  workingDays: { has: 'الثلاثاء' },
                  workingHoursOpen: { gt: closeFieldRef, lte: '01:30' },
                },
                {
                  workingDays: { has: 'الاثنين' },
                  workingHoursOpen: { gt: closeFieldRef },
                  workingHoursClose: { gt: '01:30' },
                },
              ],
            },
          ]),
        }),
      }),
    );
  });
});
