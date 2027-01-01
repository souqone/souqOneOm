import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ItemCondition } from '@prisma/client';
import { QueryListingsDto } from '../dto/query-listings.dto';
import { ListingsService } from '../listings.service';
import { partialDto } from '../../../test/helpers/dto-builders';
import { mockStoredFiles } from '../../../test/helpers/stored-files';

describe('D-550: Cars conditions IN and canonical bodyType/driveType/cancellationPolicy', () => {
  describe('QueryListingsDto.conditions', () => {
    it('parses comma-separated ItemCondition values and rejects invalid ones', async () => {
      const ok = plainToInstance(QueryListingsDto, {
        conditions: 'USED,LIKE_NEW,GOOD,FAIR,POOR',
      });
      expect(await validate(ok)).toHaveLength(0);
      expect(ok.conditions).toEqual(['USED', 'LIKE_NEW', 'GOOD', 'FAIR', 'POOR']);

      const bad = plainToInstance(QueryListingsDto, {
        conditions: 'USED,INVALID_STATE',
      });
      expect((await validate(bad)).find((e) => e.property === 'conditions')).toBeDefined();
    });
  });

  describe('ListingsService normalization and filtering', () => {
    interface ListingPrismaMock {
      brand: { findUnique: jest.Mock };
      carModel: { findUnique: jest.Mock };
      carTrim: { findUnique: jest.Mock };
      listing: {
        findFirst: jest.Mock;
        findUnique: jest.Mock;
        create: jest.Mock;
        update: jest.Mock;
      };
      outboxEvent: { create: jest.Mock };
      $transaction: jest.Mock<Promise<unknown>, [(tx: ListingPrismaMock) => Promise<unknown>]>;
    }

    const setup = () => {
      const prismaMock: ListingPrismaMock = {
        brand: { findUnique: jest.fn().mockResolvedValue({ id: 'b-1', name: 'Toyota' }) },
        carModel: { findUnique: jest.fn().mockResolvedValue({ id: 'm-1', name: 'Hilux', brandId: 'b-1' }) },
        carTrim: { findUnique: jest.fn().mockResolvedValue(null) },
        listing: {
          findFirst: jest.fn().mockResolvedValue(null),
          findUnique: jest.fn().mockResolvedValue({
            id: 'car-1',
            sellerId: 'u-1',
            deletedAt: null,
            status: 'ACTIVE',
            dealType: 'RENTAL',
            version: 1,
          }),
          create: jest.fn().mockResolvedValue({ id: 'car-1', title: 'Car' }),
          update: jest.fn().mockResolvedValue({ id: 'car-1', title: 'Car' }),
        },
        outboxEvent: { create: jest.fn().mockResolvedValue({}) },
        $transaction: jest.fn(async (cb: (tx: ListingPrismaMock) => Promise<unknown>): Promise<unknown> => cb(prismaMock)),
      };

      const redisMock = {
        get: jest.fn().mockResolvedValue(null),
        set: jest.fn().mockResolvedValue(undefined),
        del: jest.fn().mockResolvedValue(undefined),
        delPattern: jest.fn().mockResolvedValue(undefined),
      };

      const repoMock = {
        create: jest.fn().mockResolvedValue({ id: 'car-1', title: 'Car' }),
        update: jest.fn().mockResolvedValue({ id: 'car-1', title: 'Car' }),
        findMany: jest.fn().mockResolvedValue([[], 0]),
        findById: jest.fn().mockResolvedValue({
          id: 'car-1',
          sellerId: 'u-1',
          deletedAt: null,
          status: 'ACTIVE',
          dealType: 'RENTAL',
          dailyPrice: 25,
          condition: 'USED',
          fuelType: 'PETROL',
          bodyType: 'TRUCK',
          driveType: 'AWD',
          transmission: 'AUTOMATIC',
          exteriorColor: 'أبيض',
          mileage: 10000,
          version: 1,
        }),
      };

      const service = new ListingsService(
        prismaMock as never,
        redisMock as never,
        { validateLocationPair: jest.fn() } as never,
        repoMock as never,
        { emit: jest.fn() } as never,
        { assertCanPublish: jest.fn().mockResolvedValue(undefined) } as never,
        { assertWithinLimit: jest.fn().mockResolvedValue(undefined) } as never,
        mockStoredFiles(),
      );

      return { service, prismaMock, repoMock };
    };

    it('saves canonical contract bodyType, driveType, and cancellationPolicy without legacy aliases', async () => {
      const { service, repoMock } = setup();

      await service.create(
        partialDto<Parameters<ListingsService['create']>[0]>({
          title: 'Toyota Hilux',
          description: 'Clean',
          dealType: 'RENTAL',
          brandId: 'b-1',
          carModelId: 'm-1',
          year: 2023,
          price: 25,
          dailyPrice: 25,
          condition: 'USED',
          fuelType: 'PETROL',
          transmission: 'AUTOMATIC',
          exteriorColor: 'أبيض',
          mileage: 15000,
          bodyType: 'TRUCK',
          driveType: 'AWD',
          cancellationPolicy: 'MODERATE',
          governorateId: 1,
          wilayaId: 101,
          images: ['https://example.com/hilux.jpg'],
        }),
        'u-1',
      );

      expect(repoMock.create.mock.calls[0][0]).toEqual(
        expect.objectContaining({
          bodyType: 'TRUCK',
          driveType: 'AWD',
          cancellationPolicy: 'MODERATE',
        }),
      );

      await service.update(
        'car-1',
        partialDto<Parameters<ListingsService['update']>[1]>({
          bodyType: 'SUV',
          driveType: '4WD',
          cancellationPolicy: 'FLEXIBLE',
        }),
        'u-1',
      );

      expect(repoMock.update.mock.calls[0][1]).toEqual(
        expect.objectContaining({
          bodyType: 'SUV',
          driveType: '4WD',
          cancellationPolicy: 'FLEXIBLE',
        }),
      );
    });

    it('throws 400 with fieldErrors INVALID_CHOICE on old aliases (PICKUP, CONVERTIBLE, FREE) or unknown values', async () => {
      const { service } = setup();

      const cases: Array<{ field: string; payload: Record<string, string> }> = [
        { field: 'bodyType', payload: { bodyType: 'PICKUP' } },
        { field: 'bodyType', payload: { bodyType: 'CONVERTIBLE' } },
        { field: 'bodyType', payload: { bodyType: 'SPACESHIP' } },
        { field: 'driveType', payload: { driveType: '8WD' } },
        { field: 'cancellationPolicy', payload: { cancellationPolicy: 'FREE' } },
        { field: 'cancellationPolicy', payload: { cancellationPolicy: 'CUSTOM' } },
      ];

      for (const c of cases) {
        let caught: unknown;
        try {
          await service.update(
            'car-1',
            partialDto<Parameters<ListingsService['update']>[1]>(c.payload),
            'u-1',
          );
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(BadRequestException);
        expect((caught as BadRequestException).getResponse()).toMatchObject({
          statusCode: 400,
          fieldErrors: [{ field: c.field, code: 'INVALID_CHOICE' }],
        });
      }
    });

    it('findAll applies conditions IN and strict contract bodyType/driveType', async () => {
      const { service, repoMock } = setup();

      await service.findAll(
        partialDto<Parameters<ListingsService['findAll']>[0]>({
          bodyType: 'TRUCK',
          driveType: '4WD',
          conditions: [
            ItemCondition.USED,
            ItemCondition.LIKE_NEW,
            ItemCondition.GOOD,
            ItemCondition.FAIR,
            ItemCondition.POOR,
          ],
        }),
      );

      expect(repoMock.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          bodyType: 'TRUCK',
          driveType: '4WD',
          condition: {
            in: ['USED', 'LIKE_NEW', 'GOOD', 'FAIR', 'POOR'],
          },
        }),
        expect.anything(),
        expect.any(Number),
        expect.any(Number),
      );

      await expect(
        service.findAll(
          partialDto<Parameters<ListingsService['findAll']>[0]>({
            bodyType: 'CONVERTIBLE',
          }),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
