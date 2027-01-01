import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { getMetadataStorage, ValidationTypes } from 'class-validator';
import { QueryBusListingsDto } from '../../buses/dto/query-bus-listings.dto';
import { QueryEquipmentListingsDto } from '../../equipment/dto/query-equipment-listings.dto';
import { QueryOperatorListingsDto } from '../../equipment/dto/query-operator-listings.dto';
import { QueryListingsDto } from '../../listings/dto/query-listings.dto';
import { QueryPartsDto } from '../../parts/dto/query-parts.dto';
import { SearchQueryDto } from '../../search/dto/search-query.dto';
import { QueryServicesDto } from '../../services/dto/query-services.dto';

/**
 * The query contract of the public lists and of /search, read from the DTOs themselves.
 *
 * It must match the committed contract-fixtures/query-contracts.json. The mobile CI reads that
 * file, so a parameter renamed or a choice removed here fails this spec first and the mobile tests
 * next. After an intended change, rewrite the file with:
 *   UPDATE_CONTRACT_FIXTURES=1 npx jest src/common/dto/query-contracts.spec.ts
 */

const CONTRACT_FILE = join(__dirname, '..', '..', '..', 'contract-fixtures', 'query-contracts.json');

const LISTS = {
  cars: QueryListingsDto,
  buses: QueryBusListingsDto,
  equipment: QueryEquipmentListingsDto,
  operators: QueryOperatorListingsDto,
  parts: QueryPartsDto,
  services: QueryServicesDto,
  search: SearchQueryDto,
};

type ParameterKind = 'text' | 'integer' | 'number' | 'boolean' | 'choice';

interface Parameter {
  kind: ParameterKind;
  /** The value may be a comma separated list. */
  list?: true;
  values?: string[];
  min?: number;
  max?: number;
  maxLength?: number;
}

const KIND_BY_RULE: Record<string, ParameterKind> = {
  isString: 'text',
  isInt: 'integer',
  isNumber: 'number',
  isBoolean: 'boolean',
  isIn: 'choice',
  isEnum: 'choice',
};

function describeQuery(dto: new () => object): Record<string, Parameter> {
  const parameters: Record<string, Parameter> = {};
  const rules = getMetadataStorage().getTargetValidationMetadatas(dto, '', true, false);
  for (const { propertyName, name = '', type, constraints } of rules) {
    if (type === ValidationTypes.CONDITIONAL_VALIDATION) continue;
    const parameter = (parameters[propertyName] ??= { kind: 'text' });
    const kind = KIND_BY_RULE[name];
    if (kind) parameter.kind = kind;
    if (name === 'isArray') parameter.list = true;
    if (kind === 'choice') parameter.values = Object.values(constraints[0]);
    if (name === 'isPositive') parameter.min = 1;
    if (name === 'min') parameter.min = constraints[0];
    if (name === 'max') parameter.max = constraints[0];
    if (name === 'maxLength') parameter.maxLength = constraints[0];
  }
  return parameters;
}

const inOrder = <Value>(record: Record<string, Value>) =>
  Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));

const contract = Object.fromEntries(
  Object.entries(LISTS).map(([list, dto]) => [list, inOrder(describeQuery(dto))]),
);

describe('query contract', () => {
  if (process.env.UPDATE_CONTRACT_FIXTURES === '1') {
    writeFileSync(CONTRACT_FILE, `${JSON.stringify(contract, null, 2)}\n`);
  }

  it('is the one the mobile app is checked against', () => {
    expect(JSON.parse(readFileSync(CONTRACT_FILE, 'utf8'))).toEqual(contract);
  });
});
