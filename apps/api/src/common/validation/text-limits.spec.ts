import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateBusListingDto } from '../../buses/dto/create-bus-listing.dto';
import { UpdateBusListingDto } from '../../buses/dto/update-bus-listing.dto';
import { CreateEquipmentListingDto } from '../../equipment/dto/create-equipment-listing.dto';
import { UpdateEquipmentListingDto } from '../../equipment/dto/update-equipment-listing.dto';
import { CreateOperatorListingDto } from '../../equipment/dto/create-operator-listing.dto';
import { UpdateOperatorListingDto } from '../../equipment/dto/update-operator-listing.dto';
import { CreateListingDto } from '../../listings/dto/create-listing.dto';
import { UpdateListingDto } from '../../listings/dto/update-listing.dto';
import { CreatePartDto } from '../../parts/dto/create-part.dto';
import { UpdatePartDto } from '../../parts/dto/update-part.dto';
import { CreateServiceDto } from '../../services/dto/create-service.dto';
import { UpdateServiceDto } from '../../services/dto/update-service.dto';
import { resolveFieldErrorCode } from '../pipes/validation-field-errors';
import { TEXT_LIMITS } from './column-limits';

type Dto = new () => object;

const BUS_TEXTS = [
  ['make', TEXT_LIMITS.vehicleName],
  ['model', TEXT_LIMITS.vehicleName],
  ['plateNumber', TEXT_LIMITS.plateNumber],
  ['contractClient', TEXT_LIMITS.contractClient],
] as const;

const TEXTS: readonly [string, Dto, string, number][] = [
  ...[CreateBusListingDto, UpdateBusListingDto].flatMap((dto) =>
    BUS_TEXTS.map(([field, max]): [string, Dto, string, number] => [dto.name, dto, field, max]),
  ),
  ['CreatePartDto', CreatePartDto, 'partNumber', TEXT_LIMITS.partNumber],
  ['UpdatePartDto', UpdatePartDto, 'partNumber', TEXT_LIMITS.partNumber],
  ['CreateServiceDto', CreateServiceDto, 'address', TEXT_LIMITS.address],
  ['UpdateServiceDto', UpdateServiceDto, 'address', TEXT_LIMITS.address],
  ['CreateServiceDto', CreateServiceDto, 'website', TEXT_LIMITS.website],
  ['UpdateServiceDto', UpdateServiceDto, 'website', TEXT_LIMITS.website],
];

const LISTS: readonly [string, Dto, string][] = [
  ...[
    CreateBusListingDto,
    UpdateBusListingDto,
    CreateEquipmentListingDto,
    UpdateEquipmentListingDto,
    CreateListingDto,
    UpdateListingDto,
  ].map((dto): [string, Dto, string] => [dto.name, dto, 'features']),
  ...[CreatePartDto, UpdatePartDto].flatMap((dto) =>
    ['compatibleMakes', 'compatibleModels'].map((field): [string, Dto, string] => [dto.name, dto, field]),
  ),
  ...[CreateOperatorListingDto, UpdateOperatorListingDto].flatMap((dto) =>
    ['certifications', 'specializations'].map((field): [string, Dto, string] => [dto.name, dto, field]),
  ),
];

/** What is refused about one field of a request that carries only it. */
const refusals = async (dto: Dto, field: string, value: unknown) => {
  const errors = await validate(plainToInstance(dto, { [field]: value }));
  return errors.find((error) => error.property === field)?.constraints ?? {};
};

const CLOUD = 'souqone-test-cloud';

describe('texts whose column has no limit', () => {
  const env = { ...process.env };
  beforeAll(() => {
    process.env = { ...env, CLOUDINARY_CLOUD_NAME: CLOUD };
  });
  afterAll(() => {
    process.env = env;
  });

  it.each(TEXTS)('%s takes %s up to its limit and no further', async (_name, dto, field, max) => {
    expect(await refusals(dto, field, 'ا'.repeat(max))).not.toHaveProperty('maxLength');
    expect(await refusals(dto, field, 'ا'.repeat(max + 1))).toHaveProperty('maxLength');
  });

  it.each(LISTS)('%s limits each entry of %s', async (_name, dto, field) => {
    const longest = 'ا'.repeat(TEXT_LIMITS.listEntry);
    const tooLong = async (value: string[]) => {
      const [error] = await validate(plainToInstance(dto, { [field]: value }), { skipMissingProperties: true });
      return error ? resolveFieldErrorCode(error) : null;
    };

    expect(await tooLong([longest, longest])).toBeNull();
    expect(await tooLong(['ABS', `${longest}ا`])).toBe('TOO_LONG');
  });

  it.each([CreateOperatorListingDto, UpdateOperatorListingDto].map((dto) => [dto.name, dto] as const))(
    '%s takes uploaded licence pictures beside typed licences',
    async (_name, dto) => {
      const pictures = [
        `https://res.cloudinary.com/${CLOUD}/image/upload/v1767200000/souqone/operators/licences/x7k2m9q4w1e8r5t3y6u0.jpg`,
        `/uploads/1767200000000-${'a'.repeat(TEXT_LIMITS.listEntry)}.jpg`,
      ];
      const typed = 'ا'.repeat(TEXT_LIMITS.listEntry);

      expect(pictures.every((address) => address.length > TEXT_LIMITS.listEntry)).toBe(true);
      expect(await refusals(dto, 'certifications', [typed, ...pictures])).toEqual({});
      expect(await refusals(dto, 'certifications', [...pictures, `${typed}ا`])).toHaveProperty('maxTypedEntryLength');
    },
  );
});
