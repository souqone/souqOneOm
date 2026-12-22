import { createTypedMock } from '../../test/helpers/mock-factory';
import { noKnownMake } from '../../test/helpers/search-mocks';
import { PartMakesNormalizer } from '../parts/part-makes.normalizer';
import {
  containsText,
  operatorSearchTerms,
  operatorsTextWhere,
  partsTextWhere,
  withExactNumbers,
} from './search-text';

const ARABIC_MAKES = new Map([
  ['تويوتا', 'Toyota'],
  ['لاند روفر', 'Land Rover'],
]);
const makes = createTypedMock<PartMakesNormalizer>({
  resolveFilterMake: async (text) => ARABIC_MAKES.get(text) ?? null,
});

describe('PostgreSQL text search of parts', () => {
  it('looks for a word in the title, description, part number and compatible models', async () => {
    await expect(partsTextWhere('PN-16100', noKnownMake)).resolves.toEqual({
      OR: [
        {
          AND: [
            {
              OR: [
                { title: containsText('PN-16100') },
                { description: containsText('PN-16100') },
                { partNumber: containsText('PN-16100') },
                { compatibleModels: { has: 'PN-16100' } },
              ],
            },
          ],
        },
      ],
    });
  });

  it('needs every word of the text, each in any field', async () => {
    const where = await partsTextWhere('  فلتر   كامري ', noKnownMake);
    expect(where.OR).toEqual([{ AND: [expect.anything(), expect.anything()] }]);
  });

  it('matches the make by its Arabic name', async () => {
    const where = await partsTextWhere('تويوتا', makes);
    expect(where.OR).toContainEqual({ compatibleMakes: { has: 'Toyota' } });
  });

  it('matches a make whose name is two words', async () => {
    const where = await partsTextWhere('لاند روفر', makes);
    expect(where.OR).toContainEqual({ compatibleMakes: { has: 'Land Rover' } });
  });
});

describe('PostgreSQL text search of operators', () => {
  const conditionsOf = (word: string) => {
    const [everyWord] = operatorsTextWhere(word).OR ?? [];
    return everyWord;
  };

  it('looks for a word in the operator name', () => {
    expect(conditionsOf('سالم')).toEqual({
      AND: [{ OR: expect.arrayContaining([{ user: { displayName: containsText('سالم') } }]) }],
    });
  });

  it('matches the Arabic name of an equipment type', () => {
    expect(conditionsOf('حفار')).toEqual({
      AND: [{ OR: expect.arrayContaining([{ equipmentTypes: { hasSome: expect.arrayContaining(['EXCAVATOR']) } }]) }],
    });
  });

  it('matches a specialization of several words as a whole', () => {
    expect(operatorsTextWhere(' تسوية أراضي ').OR).toContainEqual({ specializations: { has: 'تسوية أراضي' } });
  });
});

it('an operator is indexed with the name, specializations and the Arabic names of equipment and type', () => {
  const terms = operatorSearchTerms({
    user: { displayName: 'سالم الحارثي' },
    specializations: ['تسوية أراضي'],
    equipmentTypes: ['EXCAVATOR'],
    operatorType: 'DRIVER',
  });
  expect(terms).toEqual([
    'سالم الحارثي',
    'تسوية أراضي',
    expect.stringContaining('حفار'),
    expect.stringContaining('سائق'),
  ]);
});

it.each([
  ['فلتر 04465-33471 كامري', 'فلتر "04465-33471" كامري'],
  ['"04465"', '"04465"'],
  ['موديل ٢٠٢٠', 'موديل "٢٠٢٠"'],
  ['فلتر زيت', 'فلتر زيت'],
])('withExactNumbers quotes only the words with digits: %s', (text, expected) => {
  expect(withExactNumbers(text)).toBe(expected);
});
