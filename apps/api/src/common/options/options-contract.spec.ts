import * as fs from 'fs';
import * as path from 'path';
import {
  BODY_TYPES,
  BODY_TYPE_ALIASES,
  CANCELLATION_POLICIES,
  DRIVE_TYPES,
  SERVICE_SPECIALIZATIONS,
  SERVICE_SPECIALIZATION_OTHER,
  normalizeOption,
} from './index';
import type * as OptionsContractModule from './options-contract';

// Jest resolves `.json` before `.ts` (moduleFileExtensions: ['js', 'json', 'ts']),
// so load the TypeScript module explicitly by extension in the spec.
const { buildOptionsContract } = require('./options-contract.ts') as typeof OptionsContractModule;

describe('options-contract', () => {
  it('matches the committed options-contract.json exactly', () => {
    const jsonPath = path.join(__dirname, 'options-contract.json');
    const raw = fs.readFileSync(jsonPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    const contract = buildOptionsContract();

    expect(parsed).toEqual(contract);
    expect(Object.keys(parsed as Record<string, unknown>)).toEqual(
      Object.keys(contract),
    );
  });

  it('keeps top-level keys sorted and arrays in declared order', () => {
    const contract = buildOptionsContract();
    const keys = Object.keys(contract);
    expect(keys).toEqual([...keys].sort());
    expect(contract.version).toBe(1);
    expect(contract.bodyType).toEqual([...BODY_TYPES]);
    expect(contract.driveType).toEqual([...DRIVE_TYPES]);
    expect(contract.cancellationPolicy).toEqual([...CANCELLATION_POLICIES]);
  });

  describe('normalizeOption', () => {
    it('returns exact match when valid', () => {
      expect(normalizeOption('SEDAN', BODY_TYPES, BODY_TYPE_ALIASES)).toBe(
        'SEDAN',
      );
      expect(normalizeOption('AWD', DRIVE_TYPES)).toBe('AWD');
    });

    it('trims and uppercases lowercase ASCII values', () => {
      expect(normalizeOption('  sedan  ', BODY_TYPES, BODY_TYPE_ALIASES)).toBe(
        'SEDAN',
      );
      expect(normalizeOption('fwd', DRIVE_TYPES)).toBe('FWD');
    });

    it('applies aliases such as PICKUP -> TRUCK', () => {
      expect(normalizeOption('PICKUP', BODY_TYPES, BODY_TYPE_ALIASES)).toBe(
        'TRUCK',
      );
      expect(normalizeOption('  pickup ', BODY_TYPES, BODY_TYPE_ALIASES)).toBe(
        'TRUCK',
      );
    });

    it('returns null for unknown, empty, or non-string values', () => {
      expect(normalizeOption('UNKNOWN', BODY_TYPES, BODY_TYPE_ALIASES)).toBeNull();
      expect(normalizeOption('', BODY_TYPES)).toBeNull();
      expect(normalizeOption('   ', BODY_TYPES)).toBeNull();
      expect(normalizeOption(null, BODY_TYPES)).toBeNull();
      expect(normalizeOption(undefined, BODY_TYPES)).toBeNull();
      expect(normalizeOption(123, BODY_TYPES)).toBeNull();
    });

    it('leaves Arabic strings untouched (no case folding on embedded Latin)', () => {
      const allowed = [
        ...SERVICE_SPECIALIZATIONS.ACCESSORIES_INSTALL,
        SERVICE_SPECIALIZATION_OTHER,
      ] as const;

      expect(
        normalizeOption('  شاشات أندرويد وCarPlay  ', allowed),
      ).toBe('شاشات أندرويد وCarPlay');
      expect(normalizeOption('أخرى', allowed)).toBe('أخرى');
      expect(normalizeOption('غير موجود', allowed)).toBeNull();
    });
  });
});
