import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateBusListingDto } from '../../buses/dto/create-bus-listing.dto';
import { UpdateBusListingDto } from '../../buses/dto/update-bus-listing.dto';
import { CreateEquipmentListingDto } from '../../equipment/dto/create-equipment-listing.dto';
import { UpdateEquipmentListingDto } from '../../equipment/dto/update-equipment-listing.dto';
import { CreateListingDto } from '../../listings/dto/create-listing.dto';
import { UpdateListingDto } from '../../listings/dto/update-listing.dto';
import { CreatePartDto } from '../../parts/dto/create-part.dto';
import { UpdatePartDto } from '../../parts/dto/update-part.dto';
import { CreateServiceDto } from '../../services/dto/create-service.dto';
import { UpdateServiceDto } from '../../services/dto/update-service.dto';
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

const FEATURE_LISTS: readonly Dto[] = [
  CreateBusListingDto,
  UpdateBusListingDto,
  CreateEquipmentListingDto,
  UpdateEquipmentListingDto,
  CreateListingDto,
  UpdateListingDto,
];

/** What is refused about one field of a request that carries only it. */
const refusals = async (dto: Dto, field: string, value: unknown) => {
  const errors = await validate(plainToInstance(dto, { [field]: value }));
  return errors.find((error) => error.property === field)?.constraints ?? {};
};

describe('texts whose column has no limit', () => {
  it.each(TEXTS)('%s takes %s up to its limit and no further', async (_name, dto, field, max) => {
    expect(await refusals(dto, field, 'ا'.repeat(max))).not.toHaveProperty('maxLength');
    expect(await refusals(dto, field, 'ا'.repeat(max + 1))).toHaveProperty('maxLength');
  });

  it.each(FEATURE_LISTS.map((dto) => [dto.name, dto] as const))('%s limits each feature', async (_name, dto) => {
    const longest = 'ا'.repeat(TEXT_LIMITS.feature);

    expect(await refusals(dto, 'features', [longest, longest])).not.toHaveProperty('maxLength');
    expect(await refusals(dto, 'features', ['ABS', `${longest}ا`])).toHaveProperty('maxLength');
  });
});
