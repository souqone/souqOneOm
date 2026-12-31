import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException } from '@nestjs/common';
import { CreateBusListingDto } from '../../buses/dto/create-bus-listing.dto';
import { CreateEquipmentListingDto } from '../../equipment/dto/create-equipment-listing.dto';
import { CreateListingDto } from '../../listings/dto/create-listing.dto';
import { CreateOperatorListingDto } from '../../operators/dto/create-operator-listing.dto';
import { CreatePartDto } from '../../parts/dto/create-part.dto';
import { CreateServiceDto } from '../../services/dto/create-service.dto';
import { createAppValidationPipe, type FieldError } from '../pipes/validation-field-errors';
import { assertListingHasImagesForCreate, type ImageGuardSection } from '../validation/listing-images.guard';
import { BUS_RULES } from './bus.rules';
import { CAR_RULES } from './car.rules';
import { EQUIPMENT_RULES } from './equipment.rules';
import { brokenRules, type FormRule, type FormValues } from './form-rules';
import { OPERATOR_RULES } from './operator.rules';
import { PART_RULES } from './part.rules';
import { SERVICE_RULES } from './service.rules';

/**
 * contract-fixtures/form-examples.json: values of an add form and the errors they get. This spec
 * holds the server to it, and the mobile app runs its own validator over the same file, so the two
 * cannot disagree on a listed case without a test failing.
 */

interface Form {
  dto: new () => object;
  rules: readonly FormRule[];
  photos?: ImageGuardSection;
}

const FORMS: Record<string, Form> = {
  buses: { dto: CreateBusListingDto, rules: BUS_RULES, photos: 'buses' },
  cars: { dto: CreateListingDto, rules: CAR_RULES, photos: 'cars' },
  equipment: { dto: CreateEquipmentListingDto, rules: EQUIPMENT_RULES, photos: 'equipment' },
  operators: { dto: CreateOperatorListingDto, rules: OPERATOR_RULES },
  parts: { dto: CreatePartDto, rules: PART_RULES, photos: 'parts' },
  services: { dto: CreateServiceDto, rules: SERVICE_RULES, photos: 'services' },
};

interface Examples {
  bases: Record<string, { form: string; values: Record<string, unknown> }>;
  examples: {
    name: string;
    base: string;
    change?: Record<string, unknown>;
    without?: string[];
    errors: FieldError[];
  }[];
}

const { bases, examples }: Examples = JSON.parse(
  readFileSync(join(__dirname, '..', '..', '..', 'contract-fixtures', 'form-examples.json'), 'utf8'),
);

const fieldErrorsOf = (error: unknown): FieldError[] => {
  if (!(error instanceof BadRequestException)) throw error;
  return (error.getResponse() as { fieldErrors: FieldError[] }).fieldErrors;
};

function photoErrors(section: ImageGuardSection | undefined, values: FormValues): FieldError[] {
  if (!section) return [];
  try {
    assertListingHasImagesForCreate(section, values.images as string[] | undefined, values.dealType as string);
    return [];
  } catch (error) {
    return fieldErrorsOf(error);
  }
}

/** The same two layers a create request goes through: the DTO, then the service's rules. */
async function errorsOf({ dto, rules, photos }: Form, values: Record<string, unknown>): Promise<FieldError[]> {
  let accepted: FormValues;
  try {
    accepted = await createAppValidationPipe().transform(values, { type: 'body', metatype: dto });
  } catch (error) {
    return fieldErrorsOf(error);
  }
  const broken = brokenRules(rules, accepted).map(({ field, code }) => ({ field, code }));
  return [...broken, ...photoErrors(photos, accepted)];
}

describe('form examples', () => {
  it.each(examples)('$name', async ({ base, change, without = [], errors }) => {
    const values = { ...bases[base].values, ...change };
    for (const field of without) delete values[field];

    expect(await errorsOf(FORMS[bases[base].form], values)).toEqual(errors);
  });
});
