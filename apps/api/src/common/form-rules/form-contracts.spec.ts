import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { getMetadataStorage, ValidationTypes } from 'class-validator';
import { CreateBusListingDto } from '../../buses/dto/create-bus-listing.dto';
import { CreateEquipmentListingDto } from '../../equipment/dto/create-equipment-listing.dto';
import { CreateListingDto } from '../../listings/dto/create-listing.dto';
import { CreateOperatorListingDto } from '../../operators/dto/create-operator-listing.dto';
import { CreatePartDto } from '../../parts/dto/create-part.dto';
import { CreateServiceDto } from '../../services/dto/create-service.dto';
import { areImagesOptional, type ImageGuardSection } from '../validation/listing-images.guard';
import { BUS_RULES } from './bus.rules';
import { CAR_RULES } from './car.rules';
import { EQUIPMENT_RULES } from './equipment.rules';
import type { FormRule, RuleCondition } from './form-rules';
import { OPERATOR_RULES } from './operator.rules';
import { PART_RULES } from './part.rules';
import { SERVICE_RULES } from './service.rules';
import { notWanted } from './shared-rules';

/**
 * The contract of the add forms: each field's limits, read from the create DTOs themselves, and the
 * rules that depend on more than one value, as the services run them.
 *
 * It must match the committed contract-fixtures/form-contracts.json, which the mobile app validates
 * with. After an intended change, rewrite the file with:
 *   UPDATE_CONTRACT_FIXTURES=1 npx jest src/common/form-rules/form-contracts.spec.ts
 */

const CONTRACT_FILE = join(__dirname, '..', '..', '..', 'contract-fixtures', 'form-contracts.json');

type FieldType = 'text' | 'integer' | 'number' | 'boolean' | 'choice' | 'date';

interface Field {
  type: FieldType;
  list?: true;
  /** Must be sent, or must be sent while `when` holds. */
  required?: true;
  when?: RuleCondition;
  values?: string[];
  min?: number;
  /** The value must be above zero. */
  positive?: true;
  max?: number;
  /** The year may not be later than next year. */
  maxNextYear?: true;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  /** The longest a typed entry of a list may be, where the list also holds uploaded pictures. */
  typedMaxLength?: number;
  pattern?: string;
  /** Only a file the user uploaded to our storage. */
  uploaded?: true;
  /** Not below this other field. */
  notBelow?: string;
}

const TYPE_BY_RULE: Record<string, FieldType> = {
  isString: 'text',
  isInt: 'integer',
  isNumber: 'number',
  isLatitude: 'number',
  isLongitude: 'number',
  isBoolean: 'boolean',
  isIn: 'choice',
  isEnum: 'choice',
  isDateString: 'date',
};

const FLAG_BY_RULE: Record<string, Partial<Field>> = {
  isArray: { list: true },
  isPositive: { positive: true },
  isListingYear: { maxNextYear: true },
  isTrustedImageUrl: { uploaded: true },
};

type Limit = 'min' | 'max' | 'minLength' | 'maxLength' | 'minItems' | 'maxItems' | 'typedMaxLength';

const LIMIT_BY_RULE: Record<string, Limit> = {
  min: 'min',
  max: 'max',
  minLength: 'minLength',
  maxLength: 'maxLength',
  arrayMinSize: 'minItems',
  arrayMaxSize: 'maxItems',
  maxTypedEntryLength: 'typedMaxLength',
};

/** Not typed into any form: the client's own operation id, and fields the server throws away. */
const IGNORED_FIELDS = new Set(['operationId', 'contactPhone', 'whatsapp']);

const inOrder = <Value>(record: Record<string, Value>) =>
  Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));

function describeFields(dto: new () => object): Record<string, Field> {
  const fields: Record<string, Field> = {};
  const optional = new Set<string>();
  // Checked only in some cases; which ones is either recorded (ValidateWhen) or one of the rules.
  const conditional = new Set<string>();
  const whens = new Map<string, RuleCondition>();
  for (const rule of getMetadataStorage().getTargetValidationMetadatas(dto, '', true, false)) {
    const { propertyName, name = '', type, constraints } = rule;
    if (IGNORED_FIELDS.has(propertyName)) continue;
    const field = (fields[propertyName] ??= { type: 'text' });
    if (type === ValidationTypes.CONDITIONAL_VALIDATION) {
      conditional.add(propertyName);
      if (name === 'isOptional') optional.add(propertyName);
      const condition = (constraints?.[0] as { condition?: RuleCondition } | undefined)?.condition;
      if (condition) whens.set(propertyName, condition);
      continue;
    }
    field.type = TYPE_BY_RULE[name] ?? field.type;
    Object.assign(field, FLAG_BY_RULE[name]);
    const limit = LIMIT_BY_RULE[name];
    if (limit) field[limit] = constraints[0];
    if (name === 'isIn') field.values = [...(constraints[0] as string[])];
    if (name === 'isEnum') field.values = Object.values(constraints[0] as Record<string, string>);
    if (name === 'matches') field.pattern = (constraints[0] as RegExp).source;
    if (name === 'isGreaterThanOrEqualTo') field.notBelow = constraints[0];
  }
  for (const [name, field] of Object.entries(fields)) {
    const when = whens.get(name);
    if (when) field.when = when;
    if (!optional.has(name) && (when || !conditional.has(name))) field.required = true;
    if (field.values) field.type = 'choice';
  }
  return inOrder(fields);
}

/** The photo rule the services apply on create, read from the image guard. */
function photoRules(section: ImageGuardSection): FormRule[] {
  return [
    {
      field: 'images',
      ...(areImagesOptional(section, 'WANTED') ? { when: [notWanted] } : {}),
      check: { kind: 'filled' },
      code: 'REQUIRED',
      message: '',
    },
  ];
}

const form = (dto: new () => object, rules: readonly FormRule[]) => ({
  fields: describeFields(dto),
  rules: rules.map(({ message: _message, ...rule }) => rule),
});

const contract = {
  buses: form(CreateBusListingDto, [...BUS_RULES, ...photoRules('buses')]),
  cars: form(CreateListingDto, [...CAR_RULES, ...photoRules('cars')]),
  equipment: form(CreateEquipmentListingDto, [...EQUIPMENT_RULES, ...photoRules('equipment')]),
  operators: form(CreateOperatorListingDto, OPERATOR_RULES),
  parts: form(CreatePartDto, [...PART_RULES, ...photoRules('parts')]),
  services: form(CreateServiceDto, [...SERVICE_RULES, ...photoRules('services')]),
};

describe('form contract', () => {
  if (process.env.UPDATE_CONTRACT_FIXTURES === '1') {
    writeFileSync(CONTRACT_FILE, `${JSON.stringify(contract, null, 2)}\n`);
  }

  it('is the one the mobile app is checked against', () => {
    expect(JSON.parse(readFileSync(CONTRACT_FILE, 'utf8'))).toEqual(JSON.parse(JSON.stringify(contract)));
  });
});
