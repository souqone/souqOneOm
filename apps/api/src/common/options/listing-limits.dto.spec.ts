import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { plainToInstance } from 'class-transformer';
import { validate, type ValidationError } from 'class-validator';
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
import { resolveFieldErrorCode } from '../pipes/validation-field-errors';
import { maxListingYear } from '../validation/listing-year';
import { MIN_LISTING_YEAR_BY_SECTION, type ListingYearSection } from './listing-year.options';

type DtoClass = new () => object;

async function errorFor(dto: DtoClass, payload: Record<string, unknown>, field: string): Promise<ValidationError | undefined> {
  const errors = await validate(plainToInstance(dto, payload));
  return errors.find((e) => e.property === field);
}

describe('listing year range and description length (same rules as the app)', () => {
  const contract: { minListingYear: Record<ListingYearSection, number> } = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, 'options-contract.json'), 'utf8'),
  );

  it('publishes the minimum year per section in options-contract.json', () => {
    expect(contract.minListingYear).toEqual({ buses: 1970, cars: 1900, equipment: 1970, parts: 1900 });
    expect(contract.minListingYear).toEqual(MIN_LISTING_YEAR_BY_SECTION);
  });

  const yearCases: Array<{ name: string; dto: DtoClass; section: ListingYearSection; field: string; base: Record<string, unknown> }> = [
    { name: 'cars create', dto: CreateListingDto, section: 'cars', field: 'year', base: {} },
    { name: 'cars update', dto: UpdateListingDto, section: 'cars', field: 'year', base: {} },
    { name: 'buses create', dto: CreateBusListingDto, section: 'buses', field: 'year', base: {} },
    { name: 'buses update', dto: UpdateBusListingDto, section: 'buses', field: 'year', base: {} },
    { name: 'equipment create', dto: CreateEquipmentListingDto, section: 'equipment', field: 'year', base: { dealType: 'SALE' } },
    { name: 'equipment update', dto: UpdateEquipmentListingDto, section: 'equipment', field: 'year', base: {} },
    { name: 'parts create yearFrom', dto: CreatePartDto, section: 'parts', field: 'yearFrom', base: {} },
    { name: 'parts create yearTo', dto: CreatePartDto, section: 'parts', field: 'yearTo', base: {} },
    { name: 'parts update yearFrom', dto: UpdatePartDto, section: 'parts', field: 'yearFrom', base: {} },
  ];

  it.each(yearCases)('$name: accepts the contract minimum and next year, refuses one year less and two years ahead', async ({ dto, section, field, base }) => {
    const min = contract.minListingYear[section];
    expect(await errorFor(dto, { ...base, [field]: min }, field)).toBeUndefined();
    expect(await errorFor(dto, { ...base, [field]: maxListingYear() }, field)).toBeUndefined();

    const tooOld = await errorFor(dto, { ...base, [field]: min - 1 }, field);
    expect(tooOld).toBeDefined();
    expect(tooOld && resolveFieldErrorCode(tooOld)).toBe('OUT_OF_RANGE');
    expect(Object.values(tooOld?.constraints ?? {})).toContain(`سنة الصنع يجب أن تكون ${min} أو أحدث`);

    expect(await errorFor(dto, { ...base, [field]: maxListingYear() + 1 }, field)).toBeDefined();
  });

  const descriptionCases: Array<{ name: string; dto: DtoClass }> = [
    { name: 'cars create', dto: CreateListingDto },
    { name: 'cars update', dto: UpdateListingDto },
    { name: 'buses create', dto: CreateBusListingDto },
    { name: 'buses update', dto: UpdateBusListingDto },
    { name: 'equipment create', dto: CreateEquipmentListingDto },
    { name: 'equipment update', dto: UpdateEquipmentListingDto },
    { name: 'parts create', dto: CreatePartDto },
    { name: 'parts update', dto: UpdatePartDto },
    { name: 'services create', dto: CreateServiceDto },
    { name: 'services update', dto: UpdateServiceDto },
  ];

  it.each(descriptionCases)('$name: description of 2000 characters passes and 2001 is TOO_LONG', async ({ dto }) => {
    expect(await errorFor(dto, { description: 'و'.repeat(2000) }, 'description')).toBeUndefined();
    const tooLong = await errorFor(dto, { description: 'و'.repeat(2001) }, 'description');
    expect(tooLong).toBeDefined();
    expect(tooLong && resolveFieldErrorCode(tooLong)).toBe('TOO_LONG');
    expect(Object.values(tooLong?.constraints ?? {})).toContain('الوصف يجب ألا يتجاوز 2000 حرف');
  });

  it.each([
    { name: 'create', dto: CreateEquipmentListingDto },
    { name: 'update', dto: UpdateEquipmentListingDto },
  ])('equipment $name: site details of 200 characters pass and 201 are TOO_LONG', async ({ dto }) => {
    expect(await errorFor(dto, { siteDetails: 'و'.repeat(200) }, 'siteDetails')).toBeUndefined();
    const tooLong = await errorFor(dto, { siteDetails: 'و'.repeat(201) }, 'siteDetails');
    expect(tooLong && resolveFieldErrorCode(tooLong)).toBe('TOO_LONG');
    expect(Object.values(tooLong?.constraints ?? {})).toContain('تفاصيل الموقع يجب ألا تتجاوز 200 حرف');
  });
});

describe('a missing title or description reads as too short, never as too long', () => {
  const cases: Array<{ name: string; dto: DtoClass; titleMin: number }> = [
    { name: 'cars', dto: CreateListingDto, titleMin: 5 },
    { name: 'buses', dto: CreateBusListingDto, titleMin: 3 },
    { name: 'equipment', dto: CreateEquipmentListingDto, titleMin: 5 },
    { name: 'parts', dto: CreatePartDto, titleMin: 3 },
    { name: 'services', dto: CreateServiceDto, titleMin: 3 },
  ];

  it.each(cases)('$name create: the first message for each missing field is its minimum length', async ({ dto, titleMin }) => {
    const errors = await validate(plainToInstance(dto, {}));
    const firstMessage = (field: string) =>
      Object.values(errors.find((e) => e.property === field)?.constraints ?? {})[0];
    expect(firstMessage('title')).toBe(`العنوان يجب أن يكون ${titleMin} أحرف على الأقل`);
    expect(firstMessage('description')).toBe('الوصف يجب أن يكون 10 أحرف على الأقل');
  });
});
