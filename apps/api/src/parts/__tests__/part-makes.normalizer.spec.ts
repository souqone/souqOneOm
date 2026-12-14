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

  it('normalizes cuid, slug, case-insensitive name, and Arabic nameAr to stored Brand.name', async () => {
    await expect(normalizer.normalize(['cbrand_toyota_01'])).resolves.toEqual(['Toyota']);
    await expect(normalizer.normalize(['NISSAN'])).resolves.toEqual(['Nissan']);
    await expect(normalizer.normalize(['toyota'])).resolves.toEqual(['Toyota']);
    await expect(normalizer.normalize(['تويوتا'])).resolves.toEqual(['Toyota']);
    await expect(normalizer.normalizeOne('  لكزس  ')).resolves.toBe('Lexus');
  });

  it('collapses any array containing "all" (any case) to ["all"]', async () => {
    await expect(normalizer.normalize(['ALL', 'Toyota'])).resolves.toEqual(['all']);
    await expect(normalizer.normalize(['Toyota', 'all'])).resolves.toEqual(['all']);
  });

  it('deduplicates while preserving first-seen order and handles empty arrays', async () => {
    await expect(normalizer.normalize([])).resolves.toEqual([]);
    await expect(
      normalizer.normalize(['تويوتا', 'nissan', 'cbrand_toyota_01', 'Toyota']),
    ).resolves.toEqual(['Toyota', 'Nissan']);
  });

  it('throws 400 BadRequestException with compatibleMakes INVALID_CHOICE on unknown brand', async () => {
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

  it('caches brands in memory so two normalizations make only one prisma call', async () => {
    await normalizer.normalize(['toyota']);
    await normalizer.normalizeOne('تويوتا');

    expect(findManyMock).toHaveBeenCalledTimes(1);
    expect(findManyMock).toHaveBeenCalledWith({
      select: { id: true, name: true, nameAr: true, slug: true },
    });
  });
});
