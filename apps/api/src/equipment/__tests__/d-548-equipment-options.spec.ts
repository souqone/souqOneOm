import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ItemCondition } from '@prisma/client';
import { QueryEquipmentListingsDto } from '../dto/query-equipment-listings.dto';
import { EquipmentListingsService } from '../equipment-listings.service';
import { trimEquipmentMake } from '../../common/options';
import { partialDto } from '../../../test/helpers/dto-builders';
import { mockStoredFiles } from '../../../test/helpers/stored-files';

describe('D-548: Equipment query validation, conditions IN, and canonical make', () => {
  describe('QueryEquipmentListingsDto enum validation', () => {
    it('rejects unknown equipmentType, dealType, condition, and conditions with validation errors (400)', async () => {
      const badEquip = plainToInstance(QueryEquipmentListingsDto, { equipmentType: 'SPACESHIP' });
      expect((await validate(badEquip)).find((e) => e.property === 'equipmentType')).toBeDefined();

      const badListing = plainToInstance(QueryEquipmentListingsDto, { dealType: 'INVALID' });
      expect((await validate(badListing)).find((e) => e.property === 'dealType')).toBeDefined();

      const badCond = plainToInstance(QueryEquipmentListingsDto, { condition: 'BROKEN' });
      expect((await validate(badCond)).find((e) => e.property === 'condition')).toBeDefined();

      const badConds = plainToInstance(QueryEquipmentListingsDto, { conditions: 'USED,INVALID_COND' });
      expect((await validate(badConds)).find((e) => e.property === 'conditions')).toBeDefined();
    });

    it('accepts valid comma-separated conditions and transforms them into an ItemCondition array', async () => {
      const dto = plainToInstance(QueryEquipmentListingsDto, {
        equipmentType: 'EXCAVATOR',
        dealType: 'SALE',
        conditions: 'USED,LIKE_NEW,GOOD,FAIR,POOR',
      });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
      expect(dto.conditions).toEqual(['USED', 'LIKE_NEW', 'GOOD', 'FAIR', 'POOR']);
    });
  });

  describe('trimEquipmentMake', () => {
    it('trims equipment make strings without alias mapping', () => {
      expect(trimEquipmentMake('  Caterpillar  ')).toBe('Caterpillar');
      expect(trimEquipmentMake('  Liebherr  ')).toBe('Liebherr');
      expect(trimEquipmentMake('   ')).toBeUndefined();
      expect(trimEquipmentMake(null)).toBeUndefined();
    });
  });

  describe('EquipmentListingsService integration', () => {
    interface EquipmentPrismaMock {
      equipmentListing: {
        findFirst: jest.Mock;
        findUnique: jest.Mock;
        create: jest.Mock;
        update: jest.Mock;
        findMany: jest.Mock;
        count: jest.Mock;
      };
      outboxEvent: {
        create: jest.Mock;
      };
      $transaction: jest.Mock<Promise<unknown>, [unknown]>;
    }

    const createMockService = () => {
      const prismaMock: EquipmentPrismaMock = {
        equipmentListing: {
          findFirst: jest.fn().mockResolvedValue(null),
          findUnique: jest.fn().mockResolvedValue({
            id: 'eq-1',
            userId: 'u-1',
            deletedAt: null,
            status: 'ACTIVE',
            dealType: 'SALE',
            price: 15000,
            make: 'CAT',
            model: '320',
            year: 2022,
            condition: 'USED',
            version: 1,
          }),
          create: jest.fn().mockResolvedValue({ id: 'eq-1', title: 'Test' }),
          update: jest.fn().mockResolvedValue({ id: 'eq-1', title: 'Test' }),
          findMany: jest.fn().mockResolvedValue([]),
          count: jest.fn().mockResolvedValue(0),
        },
        outboxEvent: { create: jest.fn().mockResolvedValue({}) },
        $transaction: jest.fn(async (arg: unknown): Promise<unknown> => {
          if (typeof arg === 'function') {
            return (arg as (tx: EquipmentPrismaMock) => Promise<unknown>)(prismaMock);
          }
          return Promise.all(arg as Promise<unknown>[]);
        }),
      };

      const service = new EquipmentListingsService(
        { validateLocationPair: jest.fn() } as never,
        prismaMock as never,
        { emit: jest.fn() } as never,
        { assertCanPublish: jest.fn().mockResolvedValue(undefined) } as never,
        { assertWithinLimit: jest.fn().mockResolvedValue(undefined) } as never,
        { recordView: jest.fn() } as never,
        mockStoredFiles(),
      );

      return { service, prismaMock };
    };

    it('trims make on create', async () => {
      const { service, prismaMock } = createMockService();
      await service.create(
        partialDto<Parameters<EquipmentListingsService['create']>[0]>({
          title: 'حفار كاتربيلر',
          description: 'بحالة ممتازة',
          equipmentType: 'EXCAVATOR',
          dealType: 'SALE',
          make: '  Caterpillar  ',
          model: '320',
          year: 2022,
          condition: 'USED',
          price: 15000,
          governorateId: 1,
          wilayaId: 101,
          images: ['https://example.com/eq.jpg'],
        }),
        'u-1',
      );

      expect(prismaMock.equipmentListing.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ make: 'Caterpillar' }),
        }),
      );
    });

    it('trims make on update and filter, and applies conditions IN in findAll', async () => {
      const { service, prismaMock } = createMockService();

      await service.update(
        'eq-1',
        'u-1',
        partialDto<Parameters<EquipmentListingsService['update']>[2]>({
          make: ' Komatsu ',
        }),
      );
      expect(prismaMock.equipmentListing.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ make: 'Komatsu' }),
        }),
      );

      await service.findAll(
        partialDto<Parameters<EquipmentListingsService['findAll']>[0]>({
          make: ' Caterpillar ',
          conditions: [
            ItemCondition.USED,
            ItemCondition.LIKE_NEW,
            ItemCondition.GOOD,
            ItemCondition.FAIR,
            ItemCondition.POOR,
          ],
        }),
      );

      expect(prismaMock.equipmentListing.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            make: { equals: 'Caterpillar', mode: 'insensitive' },
            condition: {
              in: ['USED', 'LIKE_NEW', 'GOOD', 'FAIR', 'POOR'],
            },
          }),
        }),
      );
    });
  });
});
