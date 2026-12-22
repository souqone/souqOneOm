import { EquipmentType, OperatorType, Prisma } from '@prisma/client';
import { EQUIPMENT_TYPE_LABELS, OPERATOR_TYPE_LABELS } from '../common/options/options-contract.builder';
import type { PartMakesNormalizer } from '../parts/part-makes.normalizer';

/**
 * What a typed text matches when PostgreSQL answers instead of Meilisearch: the same fields as
 * the index, without its typo tolerance and synonyms. PostgreSQL compares list columns
 * (specializations, compatible models) with whole entries only.
 */

export function searchWords(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

/** The text with every word that has a digit in quotes: Meilisearch matches quoted words as written. */
export function withExactNumbers(text: string): string {
  return text.replace(/\S*\p{Nd}\S*/gu, (word) => `"${word.replace(/"/g, '')}"`);
}

export function containsText(text: string) {
  return { contains: text, mode: Prisma.QueryMode.insensitive };
}

/** Parts: title, description, part number, compatible models and makes (Arabic or English name). */
export async function partsTextWhere(
  text: string,
  makes: Pick<PartMakesNormalizer, 'resolveFilterMake'>,
): Promise<Prisma.SparePartWhereInput> {
  const everyWord = await Promise.all(
    searchWords(text).map(async (word) => ({
      OR: [
        { title: containsText(word) },
        { description: containsText(word) },
        { partNumber: containsText(word) },
        { compatibleModels: { has: word } },
        ...makeCondition(await makes.resolveFilterMake(word)),
      ],
    })),
  );
  // «لاند روفر» is one make of two words, which no single word resolves to.
  return { OR: [{ AND: everyWord }, ...makeCondition(await makes.resolveFilterMake(text))] };
}

function makeCondition(make: string | null): Prisma.SparePartWhereInput[] {
  return make ? [{ compatibleMakes: { has: make } }] : [];
}

/** Operators: title, description, the operator's name, specializations and the equipment they run. */
export function operatorsTextWhere(text: string): Prisma.OperatorListingWhereInput {
  const everyWord = searchWords(text).map((word) => ({
    OR: [
      { title: containsText(word) },
      { description: containsText(word) },
      { user: { displayName: containsText(word) } },
      { specializations: { has: word } },
      { equipmentTypes: { hasSome: valuesLabelled(Object.values(EquipmentType), EQUIPMENT_TYPE_LABELS, word) } },
      { operatorType: { in: valuesLabelled(Object.values(OperatorType), OPERATOR_TYPE_LABELS, word) } },
    ],
  }));
  return { OR: [{ AND: everyWord }, { specializations: { has: text.trim() } }] };
}

function valuesLabelled<Value extends string>(
  values: Value[],
  labels: Record<Value, string>,
  word: string,
): Value[] {
  return values.filter((value) => labels[value].includes(word));
}

/** The operator words the index searches besides title and description: the name first, as it ranks highest. */
export function operatorSearchTerms(operator: {
  user: { displayName: string | null };
  specializations: string[];
  equipmentTypes: EquipmentType[];
  operatorType: OperatorType;
}): string[] {
  return [
    ...(operator.user.displayName ? [operator.user.displayName] : []),
    ...operator.specializations,
    ...operator.equipmentTypes.map((type) => EQUIPMENT_TYPE_LABELS[type]),
    OPERATOR_TYPE_LABELS[operator.operatorType],
  ];
}
