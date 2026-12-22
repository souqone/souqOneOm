import { Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { getMetadataStorage, validateSync } from 'class-validator';
import { CreateBusListingDto } from '../../buses/dto/create-bus-listing.dto';
import { UpdateBusListingDto } from '../../buses/dto/update-bus-listing.dto';
import { CreateEquipmentListingDto } from '../../equipment/dto/create-equipment-listing.dto';
import { CreateOperatorListingDto } from '../../equipment/dto/create-operator-listing.dto';
import { UpdateEquipmentListingDto } from '../../equipment/dto/update-equipment-listing.dto';
import { UpdateOperatorListingDto } from '../../equipment/dto/update-operator-listing.dto';
import { CreateListingDto } from '../../listings/dto/create-listing.dto';
import { UpdateListingDto } from '../../listings/dto/update-listing.dto';
import { CreatePartDto } from '../../parts/dto/create-part.dto';
import { UpdatePartDto } from '../../parts/dto/update-part.dto';
import { CreateServiceDto } from '../../services/dto/create-service.dto';
import { UpdateServiceDto } from '../../services/dto/update-service.dto';

/**
 * The listing DTOs against the columns they are written to, read from the Prisma schema: what a
 * column cannot hold is a 400 with the field's name, not a 500 from the database.
 */

type Dto = new () => object;

const SECTIONS: { model: Prisma.ModelName; create: Dto; update: Dto }[] = [
  { model: 'Listing', create: CreateListingDto, update: UpdateListingDto },
  { model: 'BusListing', create: CreateBusListingDto, update: UpdateBusListingDto },
  { model: 'EquipmentListing', create: CreateEquipmentListingDto, update: UpdateEquipmentListingDto },
  { model: 'OperatorListing', create: CreateOperatorListingDto, update: UpdateOperatorListingDto },
  { model: 'SparePart', create: CreatePartDto, update: UpdatePartDto },
  { model: 'CarService', create: CreateServiceDto, update: UpdateServiceDto },
];

type Column = (typeof Prisma.dmmf.datamodel.models)[number]['fields'][number];

function fieldsOf(dto: Dto): Set<string> {
  const rules = getMetadataStorage().getTargetValidationMetadatas(dto, '', true, false);
  return new Set(rules.map(({ propertyName }) => propertyName));
}

/** The columns a DTO writes; `version` guards an edit and is counted by the server. */
function columnsOf(model: Prisma.ModelName, dto: Dto): Column[] {
  const fields = fieldsOf(dto);
  const { fields: columns } = Prisma.dmmf.datamodel.models.find(({ name }) => name === model)!;
  return columns.filter(({ name, kind }) => kind !== 'object' && name !== 'version' && fields.has(name));
}

/** The names of the given columns a DTO accepts with that value, whichever kind of ad it is for. */
function accepting(dto: Dto, columns: Column[], value: unknown): string[] {
  const refusedBy = (dealType: string | undefined, name: string) =>
    validateSync(plainToInstance(dto, { dealType, [name]: value })).some(({ property }) => property === name);
  return columns
    .map(({ name }) => name)
    .filter((name) => ![undefined, 'SALE', 'RENTAL', 'WANTED'].some((dealType) => refusedBy(dealType, name)));
}

const isNumberColumn = ({ type, isList }: Column) => !isList && (type === 'Int' || type === 'Decimal');

function firstAmountTooLarge({ type, nativeType }: Column): number {
  if (type === 'Int') return 2 ** 31;
  const [precision, scale] = nativeType![1].map(Number);
  return 10 ** (precision - scale);
}

describe.each(SECTIONS)('$model', ({ model, create, update }) => {
  it('an edit cannot empty a required column', () => {
    const required = columnsOf(model, update).filter(({ isRequired }) => isRequired);
    expect(accepting(update, required, null)).toEqual([]);
  });

  it.each([
    ['a new ad', create],
    ['an edit', update],
  ])('%s cannot hold a number larger than its column', (_request, dto) => {
    const tooLarge = columnsOf(model, dto)
      .filter(isNumberColumn)
      .flatMap((column) => accepting(dto, [column], firstAmountTooLarge(column)));
    expect(tooLarge).toEqual([]);
  });

  it('an edit cannot put a fraction in a whole-number column', () => {
    const wholeNumbers = columnsOf(model, update).filter(({ type, isList }) => type === 'Int' && !isList);
    expect(accepting(update, wholeNumbers, 1.5)).toEqual([]);
  });
});
