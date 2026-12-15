import { BadRequestException } from '@nestjs/common';
import { PartMakesNormalizer } from '../part-makes.normalizer';
import { PrismaService } from '../../prisma/prisma.service';
import { partialEntity } from '../../../test/helpers/dto-builders';

const SAMPLE_BRANDS = [
  { id: 'cbrand_toyota_01', name: 'Toyota', nameAr: 'تويوتا', slug: 'toyota' },
  { id: 'cbrand_nissan_02', name: 'Nissan', nameAr: 'نيسان', slug: 'nissan' },
  { id: 'cbrand_lexus_03', name: 'Lexus', nameAr: 'لكزس', slug: 'lexus' },
];

describe('PartMakesNormalizer', () => {
  let normalizer: PartMakesNormalizer;
  let findManyMock: jest.Mock;

  beforeEach(() => {
    findManyMock = jest.fn().mockResolvedValue(SAMPLE_BRANDS);
    const prismaStub = partialEntity<PrismaService>({
      brand: partialEntity<PrismaService['brand']>({
        findMany: findManyMock,
      }),
    });
    normalizer = new PartMakesNormalizer(prismaStub);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('normalizes cuid, slug, case-insensitive name, and Arabic nameAr to stored Brand.name', async () => {
    await expect(normalizer.normalize(['cbrand_toyota_01'])).resolves.toEqual(['Toyota']);
    await expect(normalizer.normalize(['NISSAN'])).resolves.toEqual(['Nissan']);
    await expect(normalizer.normalize(['toyota'])).resolves.toEqual(['Toyota']);
    await expect(normalizer.normalize(['تويوتا'])).resolves.toEqual(['Toyota']);
    await expect(normalizer.resolveFilterMake('  لكزس  ')).resolves.toBe('Lexus');
  });

  it('collapses any array containing "all" (any case) to ["all"]', async () => {
    await expect(normalizer.normalize(['ALL', 'Toyota'])).resolves.toEqual(['all']);
    await expect(normalizer.normalize(['Toyota', 'all'])).resolves.toEqual(['all']);
    await expect(normalizer.resolveFilterMake('ALL')).resolves.toBe('all');
  });

  it('deduplicates while preserving first-seen order and handles empty arrays', async () => {
    await expect(normalizer.normalize([])).resolves.toEqual([]);
    await expect(
      normalizer.normalize(['تويوتا', 'nissan', 'cbrand_toyota_01', 'Toyota']),
    ).resolves.toEqual(['Toyota', 'Nissan']);
  });

  it('throws 400 BadRequestException with compatibleMakes INVALID_CHOICE on unknown brand in normalize()', async () => {
    let caught: unknown;
    try {
      await normalizer.normalize(['UnknownBrand']);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(BadRequestException);
    const response = (caught as BadRequestException).getResponse();
    expect(response).toMatchObject({
      statusCode: 400,
      fieldErrors: [{ field: 'compatibleMakes', code: 'INVALID_CHOICE' }],
    });
  });

  it('resolveFilterMake returns null (never throws) for unknown or empty values', async () => {
    await expect(normalizer.resolveFilterMake('شفروليه')).resolves.toBeNull();
    await expect(normalizer.resolveFilterMake('متوافق مع الجميع')).resolves.toBeNull();
    await expect(normalizer.resolveFilterMake('   ')).resolves.toBeNull();
    await expect(normalizer.resolveFilterMake('')).resolves.toBeNull();
  });

  it('caches brands in memory so two normalizations make only one prisma call', async () => {
    await normalizer.normalize(['toyota']);
    await normalizer.resolveFilterMake('تويوتا');

    expect(findManyMock).toHaveBeenCalledTimes(1);
    expect(findManyMock).toHaveBeenCalledWith({
      select: { id: true, name: true, nameAr: true, slug: true },
    });
  });

  it('reloads brands after the 10-minute cache TTL expires', async () => {
    const startMs = 1_700_000_000_000;
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(startMs);

    await normalizer.resolveFilterMake('toyota');
    expect(findManyMock).toHaveBeenCalledTimes(1);

    // Still within 10 minutes
    nowSpy.mockReturnValue(startMs + 9 * 60 * 1000);
    await normalizer.resolveFilterMake('nissan');
    expect(findManyMock).toHaveBeenCalledTimes(1);

    // Past 10-minute TTL
    nowSpy.mockReturnValue(startMs + 10 * 60 * 1000 + 1);
    await normalizer.resolveFilterMake('lexus');
    expect(findManyMock).toHaveBeenCalledTimes(2);
  });

  it('deduplicates concurrent calls on an empty cache into one brand.findMany call', async () => {
    let resolveBrands!: (rows: typeof SAMPLE_BRANDS) => void;
    findManyMock.mockImplementationOnce(
      () =>
        new Promise<typeof SAMPLE_BRANDS>((resolve) => {
          resolveBrands = resolve;
        }),
    );

    const p1 = normalizer.resolveFilterMake('toyota');
    const p2 = normalizer.resolveFilterMake('تويوتا');
    resolveBrands(SAMPLE_BRANDS);

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe('Toyota');
    expect(r2).toBe('Toyota');
    expect(findManyMock).toHaveBeenCalledTimes(1);
  });

  it('clears inFlight on brand.findMany rejection so the next call loads again', async () => {
    findManyMock
      .mockRejectedValueOnce(new Error('DB transient error'))
      .mockResolvedValueOnce(SAMPLE_BRANDS);

    await expect(normalizer.resolveFilterMake('toyota')).rejects.toThrow('DB transient error');
    await expect(normalizer.resolveFilterMake('toyota')).resolves.toBe('Toyota');
    expect(findManyMock).toHaveBeenCalledTimes(2);
  });
});
