import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ItemCondition } from '@prisma/client';
import { QueryEquipmentListingsDto } from '../dto/query-equipment-listings.dto';
import { EquipmentListingsService } from '../equipment-listings.service';
import { normalizeEquipmentMake } from '../../common/options';
import { partialDto } from '../../../test/helpers/dto-builders';

describe('D-548: Equipment query validation, conditions IN, and canonical make', () => {
  describe('QueryEquipmentListingsDto enum validation', () => {
    it('rejects unknown equipmentType, listingType, condition, and conditions with validation errors (400)', async () => {
      const badEquip = plainToInstance(QueryEquipmentListingsDto, { equipmentType: 'SPACESHIP' });
      expect((await validate(badEquip)).find((e) => e.property === 'equipmentType')).toBeDefined();

      const badListing = plainToInstance(QueryEquipmentListingsDto, { listingType: 'INVALID' });
      expect((await validate(badListing)).find((e) => e.property === 'listingType')).toBeDefined();

      const badCond = plainToInstance(QueryEquipmentListingsDto, { condition: 'BROKEN' });
      expect((await validate(badCond)).find((e) => e.property === 'condition')).toBeDefined();

      const badConds = plainToInstance(QueryEquipmentListingsDto, { conditions: 'USED,INVALID_COND' });
      expect((await validate(badConds)).find((e) => e.property === 'conditions')).toBeDefined();
    });

    it('accepts valid comma-separated conditions and transforms them into an ItemCondition array', async () => {
      const dto = plainToInstance(QueryEquipmentListingsDto, {
        equipmentType: 'EXCAVATOR',
        listingType: 'EQUIPMENT_SALE',
        conditions: 'USED,LIKE_NEW,GOOD,FAIR,POOR',
      });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
      expect(dto.conditions).toEqual(['USED', 'LIKE_NEW', 'GOOD', 'FAIR', 'POOR']);
    });
  });

  describe('normalizeEquipmentMake', () => {
    it('normalizes known English/Arabic/short aliases to canonical keys and keeps custom names trimmed', () => {
      expect(normalizeEquipmentMake('cat')).toBe('Caterpillar');
      expect(normalizeEquipmentMake('CAT')).toBe('Caterpillar');
      expect(normalizeEquipmentMake(' كاتربيلر ')).toBe('Caterpillar');
      expect(normalizeEquipmentMake('كاتربلر')).toBe('Caterpillar');
      expect(normalizeEquipmentMake('جي سي بي')).toBe('JCB');
      expect(normalizeEquipmentMake('sany')).toBe('SANY');
      expect(normalizeEquipmentMake('  Liebherr  ')).toBe('Liebherr');
      expect(normalizeEquipmentMake('   ')).toBeUndefined();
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
            listingType: 'EQUIPMENT_SALE',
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
        { validateLocationPair: jest.fn(), syncLocation: jest.fn(), clearLocation: jest.fn() } as never,
        prismaMock as never,
        { emit: jest.fn() } as never,
        { assertCanPublish: jest.fn().mockResolvedValue(undefined) } as never,
        { assertWithinLimit: jest.fn().mockResolvedValue(undefined) } as never,
        { recordView: jest.fn() } as never,
      );

      return { service, prismaMock };
    };

    it('normalizes make on create (alias -> key, custom -> trimmed)', async () => {
      const { service, prismaMock } = createMockService();
      await service.create(
        partialDto<Parameters<EquipmentListingsService['create']>[0]>({
          title: 'حفار كاتربيلر',
          description: 'بحالة ممتازة',
          equipmentType: 'EXCAVATOR',
          listingType: 'EQUIPMENT_SALE',
          make: '  cat  ',
          price: 15000,
          governorateId: 1,
          wilayaId: 101,
        }),
        'u-1',
      );

      expect(prismaMock.equipmentListing.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ make: 'Caterpillar' }),
        }),
      );
    });

    it('normalizes make on update and filter, and applies conditions IN in findAll', async () => {
      const { service, prismaMock } = createMockService();

      await service.update(
        'eq-1',
        'u-1',
        partialDto<Parameters<EquipmentListingsService['update']>[2]>({
          make: 'كوماتسو',
        }),
      );
      expect(prismaMock.equipmentListing.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ make: 'Komatsu' }),
        }),
      );

      await service.findAll(
        partialDto<Parameters<EquipmentListingsService['findAll']>[0]>({
          make: 'كاتربلر',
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
