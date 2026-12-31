import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { MAX_IMAGES_BY_SECTION } from '../options';
import { createAppValidationPipe } from '../pipes/validation-field-errors';
import { UpdatePartDto } from '../../parts/dto/update-part.dto';
import { UpdateServiceDto } from '../../services/dto/update-service.dto';
import { ServicesService } from '../../services/services.service';
import { PrismaService } from '../../prisma/prisma.service';
import { partialDto } from '../../../test/helpers/dto-builders';
import { createMockPrisma, createTypedMock } from '../../../test/helpers/mock-factory';
import { expectFieldErrors } from '../../../test/helpers/expect-field-errors';
import { mockStoredFiles } from '../../../test/helpers/stored-files';

function makeUrls(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `/uploads/s-${i}.jpg`);
}

describe('TASK 3a FIX 4: Services and Parts PATCH images', () => {
  const pipe = createAppValidationPipe();

  describe('H2: UpdatePartDto takes the photo list of our own uploads', () => {
    const asPartUpdate = (body: object) => pipe.transform(body, { type: 'body', metatype: UpdatePartDto });

    it('accepts a list of our uploads', async () => {
      const images = makeUrls(2);

      await expect(asPartUpdate({ images })).resolves.toMatchObject({ images });
    });

    it('rejects a photo from another site', async () => {
      await expect(asPartUpdate({ images: ['https://example.com/p.jpg'] })).rejects.toThrow(BadRequestException);
    });

    it('accepts valid UpdatePartDto without images', async () => {
      const transformed = await pipe.transform(
        { title: 'قطعة محدثة', price: 35, version: 1 },
        { type: 'body', metatype: UpdatePartDto },
      );
      expect(transformed).toMatchObject({ title: 'قطعة محدثة', price: 35, version: 1 });
    });
  });

  describe('H1: Services PATCH images rules (ACTIVE vs non-ACTIVE, maxImages, transaction)', () => {
    const setupService = (status: 'ACTIVE' | 'DRAFT' | 'ARCHIVED') => {
      const txMock = {
        carServiceImage: {
          findMany: jest.fn().mockResolvedValue([]),
          deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
          createMany: jest.fn().mockResolvedValue({ count: 2 }),
        },
        outboxEvent: {
          create: jest.fn().mockResolvedValue({}),
        },
      };
      const prismaMock: Record<string, unknown> = {
        carService: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'srv-1',
            userId: 'u1',
            status,
            deletedAt: null,
            priceFrom: 10,
            priceTo: 50,
            serviceType: 'MAINTENANCE',
            specializations: ['OIL_AND_FILTERS'],
            governorateId: 1,
            wilayaId: 1,
            version: 1,
          }),
          update: jest.fn().mockResolvedValue({
            id: 'srv-1',
            userId: 'u1',
            status,
            version: 2,
          }),
        },
        carServiceImage: txMock.carServiceImage,
        $executeRaw: jest.fn().mockResolvedValue(1),
        outboxEvent: txMock.outboxEvent,
      };
      prismaMock.$transaction = jest.fn(async (cb: (tx: typeof prismaMock) => Promise<unknown>) =>
        cb(prismaMock),
      );
      const service = new ServicesService(
        createTypedMock<ConstructorParameters<typeof ServicesService>[0]>({
          validateLocationPair: jest.fn(),
        }),
        createMockPrisma<PrismaService>(prismaMock),
        createTypedMock<ConstructorParameters<typeof ServicesService>[2]>({
          del: jest.fn(),
          delPattern: jest.fn(),
        }),
        createTypedMock<ConstructorParameters<typeof ServicesService>[3]>({ emit: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof ServicesService>[4]>({ assertCanPublish: jest.fn() }),
        createTypedMock<ConstructorParameters<typeof ServicesService>[5]>({ assertWithinLimit: jest.fn() }),
        mockStoredFiles(),
      );
      return { service, txMock };
    };

    it('rejects images: [] on an ACTIVE service with 400 images REQUIRED', async () => {
      const { service, txMock } = setupService('ACTIVE');
      try {
        await service.update('srv-1', 'u1', partialDto<UpdateServiceDto>({ images: [] }));
        fail('Expected BadRequestException');
      } catch (err) {
        expectFieldErrors(err, [{ field: 'images', code: 'REQUIRED' }]);
      }
      expect(txMock.carServiceImage.deleteMany).not.toHaveBeenCalled();
    });

    it.each(['DRAFT', 'ARCHIVED'] as const)(
      'allows images: [] on non-ACTIVE (%s) service and deletes images in transaction',
      async (status) => {
        const { service, txMock } = setupService(status);
        await expect(
          service.update('srv-1', 'u1', partialDto<UpdateServiceDto>({ images: [] })),
        ).resolves.toBeDefined();
        expect(txMock.carServiceImage.deleteMany).toHaveBeenCalledWith({
          where: { carServiceId: 'srv-1' },
        });
        expect(txMock.carServiceImage.createMany).not.toHaveBeenCalled();
      },
    );

    it('rejects 11 images (> MAX_IMAGES_BY_SECTION.services) in both DTO and service with OUT_OF_RANGE', async () => {
      const tooMany = makeUrls(MAX_IMAGES_BY_SECTION.services + 1);
      await expect(
        pipe.transform({ images: tooMany }, { type: 'body', metatype: UpdateServiceDto }),
      ).rejects.toThrow(BadRequestException);

      const { service, txMock } = setupService('ACTIVE');
      try {
        await service.update('srv-1', 'u1', partialDto<UpdateServiceDto>({ images: tooMany }));
        fail('Expected BadRequestException');
      } catch (err) {
        expectFieldErrors(err, [{ field: 'images', code: 'OUT_OF_RANGE' }]);
      }
      expect(txMock.carServiceImage.deleteMany).not.toHaveBeenCalled();
    });

    it('replaces 1..10 images in one transaction on ACTIVE service', async () => {
      const { service, txMock } = setupService('ACTIVE');
      const next = makeUrls(MAX_IMAGES_BY_SECTION.services);
      await expect(
        service.update('srv-1', 'u1', partialDto<UpdateServiceDto>({ images: next })),
      ).resolves.toBeDefined();
      expect(txMock.carServiceImage.deleteMany).toHaveBeenCalledWith({
        where: { carServiceId: 'srv-1' },
      });
      expect(txMock.carServiceImage.createMany).toHaveBeenCalledWith({
        data: next.map((url, index) => ({
          carServiceId: 'srv-1',
          url,
          order: index,
          isPrimary: index === 0,
        })),
      });
    });
  });
});
