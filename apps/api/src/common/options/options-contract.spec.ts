import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import {
  BusType,
  EquipmentType,
  FuelType,
  ItemCondition,
  ListingType,
  OperatorType,
  PartCategory,
  PartCondition,
  ProviderType,
  ServiceType,
  Transmission,
} from '@prisma/client';
import {
  ALL_SERVICE_SPECIALIZATION_KEYS,
  BODY_TYPES,
  CANCELLATION_POLICIES,
  COMPATIBLE_VEHICLE_TYPES,
  DEAL_TYPE_BY_SECTION,
  DRIVE_TYPES,
  EQUIPMENT_MAKE_KEYS,
  MAX_IMAGES_BY_SECTION,
  PART_QUANTITIES,
  SERVICE_SPECIALIZATIONS,
  WARRANTY_DURATIONS,
  WORKING_DAYS,
  isValidServiceSpecialization,
  matchContractOption,
} from './index';
import { buildOptionsContract, OptionsContract } from './options-contract.builder';
import { SEARCH_CONDITION_VALUES } from '../../search/dto/search-query.dto';
import { INDEX_CONFIGS } from '../../search/search.service';

describe('options-contract (v3) & CI contract check', () => {
  const contractPath = path.resolve(__dirname, 'options-contract.json');
  const committed: OptionsContract = JSON.parse(
    fs.readFileSync(contractPath, 'utf8'),
  ) as OptionsContract;

  it('committed options-contract.json deep-equals buildOptionsContract()', () => {
    const built = buildOptionsContract();
    expect(committed).toEqual(built);
    expect(committed.version).toBe(3);
    expect(committed.bodyType).not.toContain('CONVERTIBLE');
  });

  it('every key in every option list has a non-empty Arabic label in contract.labels', () => {
    const arrayFields = [
      'bodyType',
      'busType',
      'cancellationPolicy',
      'dealType',
      'driveType',
      'equipmentMake',
      'equipmentType',
      'fuelType',
      'itemCondition',
      'operatorType',
      'partCategory',
      'partCondition',
      'providerType',
      'serviceType',
      'transmission',
    ] as const;

    for (const field of arrayFields) {
      const keys = committed[field] as readonly string[];
      const labelMap = committed.labels[field] as Record<string, string>;
      expect(Object.keys(labelMap).sort()).toEqual([...keys].sort());
      for (const k of keys) {
        expect(typeof labelMap[k]).toBe('string');
        expect(labelMap[k].trim().length).toBeGreaterThan(0);
      }
    }

    const allSpecKeys = Object.values(committed.serviceSpecializations).flat();
    expect(Object.keys(committed.labels.serviceSpecializations).sort()).toEqual(
      [...allSpecKeys].sort(),
    );
    for (const key of allSpecKeys) {
      expect(committed.labels.serviceSpecializations[key].trim().length).toBeGreaterThan(0);
    }
  });

  it('labels bus listings that carry an operating contract', () => {
    expect(committed.labels.busContract).toEqual({
      SALE_WITH_CONTRACT: 'بيع مع عقد تشغيل',
      WITH_CONTRACT: 'مع عقد تشغيل',
    });
  });

  it('CI contract check: Prisma enums, validator lists, and search filterableAttributes match options-contract.json', () => {
    expect(committed.bodyType).toEqual([...BODY_TYPES]);
    expect(committed.driveType).toEqual([...DRIVE_TYPES]);
    expect(committed.cancellationPolicy).toEqual([...CANCELLATION_POLICIES]);
    expect(committed.dealType).toEqual(Object.values(ListingType));
    expect(committed.dealTypeBySection).toEqual({
      buses: [...DEAL_TYPE_BY_SECTION.buses],
      cars: [...DEAL_TYPE_BY_SECTION.cars],
      equipment: [...DEAL_TYPE_BY_SECTION.equipment],
      parts: [...DEAL_TYPE_BY_SECTION.parts],
    });
    expect(committed.equipmentMake).toEqual([...EQUIPMENT_MAKE_KEYS]);
    expect(committed.busType).toEqual(Object.values(BusType));
    expect(committed.equipmentType).toEqual(Object.values(EquipmentType));
    expect(committed.fuelType).toEqual(Object.values(FuelType));
    expect(committed.itemCondition).toEqual(Object.values(ItemCondition));
    expect(committed.operatorType).toEqual(Object.values(OperatorType));
    expect(committed.partCategory).toEqual(Object.values(PartCategory));
    expect(committed.partCondition).toEqual(Object.values(PartCondition));
    expect(committed.providerType).toEqual(Object.values(ProviderType));
    expect(committed.serviceType).toEqual(Object.values(ServiceType));
    expect(committed.transmission).toEqual(Object.values(Transmission));
    expect(committed.warrantyDuration).toEqual([...WARRANTY_DURATIONS]);
    expect(committed.partQuantity).toEqual([...PART_QUANTITIES]);
    expect(committed.compatibleVehicleTypes).toEqual([...COMPATIBLE_VEHICLE_TYPES]);
    expect(committed.workingDays).toEqual([...WORKING_DAYS]);
    expect(committed.maxImages).toEqual({
      buses: MAX_IMAGES_BY_SECTION.buses,
      cars: MAX_IMAGES_BY_SECTION.cars,
      equipment: MAX_IMAGES_BY_SECTION.equipment,
      parts: MAX_IMAGES_BY_SECTION.parts,
      services: MAX_IMAGES_BY_SECTION.services,
    });

    // Service specializations match validator list
    const flatSpecs = Object.values(committed.serviceSpecializations).flat();
    expect(new Set(flatSpecs)).toEqual(new Set(ALL_SERVICE_SPECIALIZATION_KEYS));

    // SearchQueryDto condition union matches itemCondition U partCondition
    const expectedSearchConditions = new Set([
      ...committed.itemCondition,
      ...committed.partCondition,
    ]);
    expect(new Set(SEARCH_CONDITION_VALUES)).toEqual(expectedSearchConditions);

    // Search index filterableAttributes stay aligned with indexed contract fields
    expect(INDEX_CONFIGS.listings.filterableAttributes).toEqual(
      expect.arrayContaining(['dealType', 'fuelType', 'transmission', 'condition']),
    );
    expect(INDEX_CONFIGS.buses.filterableAttributes).toEqual(
      expect.arrayContaining(['dealType', 'busType']),
    );
    expect(INDEX_CONFIGS.equipment.filterableAttributes).toEqual(
      expect.arrayContaining(['equipmentType', 'dealType', 'condition', 'make']),
    );
    expect(INDEX_CONFIGS.parts.filterableAttributes).toEqual(
      expect.arrayContaining(['dealType', 'partCategory', 'condition', 'compatibleMakes']),
    );
    expect(INDEX_CONFIGS.operators.filterableAttributes).toEqual(
      expect.arrayContaining(['operatorType', 'isAvailableForWork']),
    );
    expect(INDEX_CONFIGS.services.filterableAttributes).toEqual(
      expect.arrayContaining(['serviceType', 'providerType']),
    );

    expect(committed.warrantyDuration).toEqual([
      'ONE_MONTH',
      'THREE_MONTHS',
      'SIX_MONTHS',
      'ONE_YEAR',
      'TWO_YEARS',
    ]);
    expect(committed.partQuantity).toEqual([
      'ONE',
      'TWO_TO_FIVE',
      'SIX_TO_TEN',
      'ELEVEN_TO_TWENTY',
      'TWENTY_TO_FIFTY',
      'FIFTY_TO_HUNDRED',
      'OVER_HUNDRED',
    ]);
    expect(committed.compatibleVehicleTypes).toEqual(['CAR', 'BUS', 'EQUIPMENT']);
    expect(committed.workingDays).toHaveLength(7);
    expect(Object.keys(committed.labels.warrantyDuration).sort()).toEqual(
      [...committed.warrantyDuration].sort(),
    );
    expect(Object.keys(committed.labels.partQuantity).sort()).toEqual(
      [...committed.partQuantity].sort(),
    );
    expect(Object.keys(committed.labels.compatibleVehicleTypes).sort()).toEqual(
      [...committed.compatibleVehicleTypes].sort(),
    );
  });

  describe('matchContractOption (strict, no aliases)', () => {
    it('matches exact contract keys', () => {
      expect(matchContractOption('SEDAN', BODY_TYPES)).toBe('SEDAN');
      expect(matchContractOption('  AWD  ', DRIVE_TYPES)).toBe('AWD');
      expect(matchContractOption('FLEXIBLE', CANCELLATION_POLICIES)).toBe('FLEXIBLE');
    });

    it('rejects old aliases, removed values, lowercase, and unknown inputs', () => {
      expect(matchContractOption('PICKUP', BODY_TYPES)).toBeNull();
      expect(matchContractOption('CONVERTIBLE', BODY_TYPES)).toBeNull();
      expect(matchContractOption('sedan', BODY_TYPES)).toBeNull();
      expect(matchContractOption('FREE', CANCELLATION_POLICIES)).toBeNull();
      expect(matchContractOption('', BODY_TYPES)).toBeNull();
      expect(matchContractOption(null, BODY_TYPES)).toBeNull();
      expect(matchContractOption(undefined, BODY_TYPES)).toBeNull();
    });
  });

  describe('isValidServiceSpecialization', () => {
    it('accepts valid English contract keys and rejects Arabic or mismatched serviceType keys', () => {
      expect(isValidServiceSpecialization('OIL_AND_FILTERS', ServiceType.MAINTENANCE)).toBe(true);
      expect(isValidServiceSpecialization('OIL_AND_FILTERS', ServiceType.CLEANING)).toBe(false);
      expect(isValidServiceSpecialization('تغيير زيت وفلاتر', ServiceType.MAINTENANCE)).toBe(false);
      expect(isValidServiceSpecialization('UNKNOWN_SPEC')).toBe(false);
      expect(SERVICE_SPECIALIZATIONS.MAINTENANCE).toContain('OIL_AND_FILTERS');
    });
  });
});
