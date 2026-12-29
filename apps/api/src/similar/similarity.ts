import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { FeedEntityType } from '../home-feed/home-feed.constants';

/** An ad as its card holds it: the row of its section's list, as JSON. */
export type CardFields = Readonly<Record<string, unknown>>;

/** 'close' is the same kind of thing; 'related' fills the row from the rest of the section. */
export type SimilarLevel = 'close' | 'related';

export interface SimilarContext {
  /** One name for a maker that ads write in Arabic or in English. */
  makerOf: (make: string) => string;
}

/** How much of one thing about the opened ad another ad has, 0 to 1; null when the opened ad does not say it. */
type Match = (subject: CardFields, other: CardFields, context: SimilarContext) => number | null;

type Trait = readonly [weight: number, match: Match];

export interface SimilarSectionRules {
  /** Only ads of the same kind are close; the rest of the section is offered apart, as related. */
  isKindStrict: boolean;
  traits: readonly Trait[];
}

/** How much the resemblance counts, and how much the home's own score of the ad. */
export const SIMILARITY_SHARE = 0.8;
export const BASE_SCORE_SHARE = 0.2;

const SAME_WILAYA = 1;
const SAME_GOVERNORATE = 0.6;
/** A year apart costs an eighth. */
const YEARS_APART = 8;

const textOf = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim().toLowerCase() : null;

const numberOf = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const textsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(textOf).filter((text): text is string => text !== null) : [];

const positive = (value: unknown): number | null => {
  const amount = numberOf(value);
  return amount !== null && amount > 0 ? amount : null;
};

const closeness = (wanted: number, found: number): number => Math.max(0, 1 - Math.abs(wanted - found) / wanted);

const same =
  (field: string): Match =>
  (subject, other) => {
    const wanted = textOf(subject[field]);
    if (wanted === null) return null;
    return textOf(other[field]) === wanted ? 1 : 0;
  };

const sharedShare =
  (field: string): Match =>
  (subject, other) => {
    const wanted = textsOf(subject[field]);
    if (wanted.length === 0) return null;
    const found = new Set(textsOf(other[field]));
    return wanted.filter((item) => found.has(item)).length / wanted.length;
  };

const sameMake: Match = (subject, other, { makerOf }) => {
  const wanted = textOf(subject.make);
  if (wanted === null) return null;
  const found = textOf(other.make);
  return found !== null && makerOf(found) === makerOf(wanted) ? 1 : 0;
};

/** A model name means nothing under another maker. */
const sameModel: Match = (subject, other, context) => {
  const wanted = textOf(subject.model);
  if (wanted === null) return null;
  return textOf(other.model) === wanted && sameMake(subject, other, context) === 1 ? 1 : 0;
};

const sameContract: Match = (subject, other) =>
  typeof subject.hasContract === 'boolean' ? Number(subject.hasContract === other.hasContract) : null;

const nearYear: Match = (subject, other) => {
  const wanted = numberOf(subject.year);
  if (wanted === null) return null;
  const found = numberOf(other.year);
  return found === null ? 0 : Math.max(0, 1 - Math.abs(wanted - found) / YEARS_APART);
};

const nearCapacity: Match = (subject, other) => {
  const wanted = positive(subject.capacity);
  if (wanted === null) return null;
  const found = positive(other.capacity);
  return found === null ? 0 : closeness(wanted, found);
};

/** Parts fit a span of years; an open end fits every year on that side. */
const sharedYears: Match = (subject, other) => {
  const span = (card: CardFields) => [numberOf(card.yearFrom), numberOf(card.yearTo)] as const;
  const [from, to] = span(subject);
  if (from === null && to === null) return null;
  const [otherFrom, otherTo] = span(other);
  if (otherFrom === null && otherTo === null) return 0;
  return Number((from ?? -Infinity) <= (otherTo ?? Infinity) && (otherFrom ?? -Infinity) <= (to ?? Infinity));
};

const nearPlace: Match = (subject, other) => {
  const governorate = numberOf(subject.governorateId);
  if (governorate === null) return null;
  const wilaya = numberOf(subject.wilayaId);
  if (wilaya !== null && numberOf(other.wilayaId) === wilaya) return SAME_WILAYA;
  return numberOf(other.governorateId) === governorate ? SAME_GOVERNORATE : 0;
};

/** A price and what it buys. Only two prices of one basis are compared. */
interface Price {
  basis: string;
  amount: number;
}

type ReadPrice = (card: CardFields) => Price | null;

type PriceFields = readonly (readonly [field: string, basis: string])[];

function firstPrice(card: CardFields, fields: PriceFields): Price | null {
  for (const [field, basis] of fields) {
    const amount = positive(card[field]);
    if (amount !== null) return { basis, amount };
  }
  return null;
}

/** As the section lists read it: a day's rent is never weighed against a month's or a sale price. */
const dealPrice: ReadPrice = (card) => {
  if (card.dealType === 'RENTAL') return firstPrice(card, [['dailyPrice', 'day'], ['monthlyPrice', 'month']]);
  if (card.dealType === 'WANTED') return firstPrice(card, [['budgetMax', 'budget'], ['budgetMin', 'budget'], ['price', 'budget']]);
  return firstPrice(card, [['price', 'sale']]);
};

const fieldPrice =
  (field: string): ReadPrice =>
  (card) =>
    firstPrice(card, [[field, field]]);

const nearPrice =
  (read: ReadPrice): Match =>
  (subject, other) => {
    const wanted = read(subject);
    if (wanted === null) return null;
    const found = read(other);
    return found !== null && found.basis === wanted.basis ? closeness(wanted.amount, found.amount) : 0;
  };

export const SIMILAR_RULES: Record<FeedEntityType, SimilarSectionRules> = {
  [ENTITY_TYPES.LISTING]: {
    isKindStrict: false,
    traits: [
      [0.3, sameModel],
      [0.2, sameMake],
      [0.2, same('bodyType')],
      [0.2, nearPrice(dealPrice)],
      [0.05, nearYear],
      [0.05, nearPlace],
    ],
  },
  [ENTITY_TYPES.BUS_LISTING]: {
    isKindStrict: false,
    traits: [
      [0.3, same('busType')],
      [0.2, nearPrice(dealPrice)],
      [0.15, nearCapacity],
      [0.1, nearPlace],
      [0.1, sameMake],
      [0.05, sameModel],
      [0.05, nearYear],
      [0.05, sameContract],
    ],
  },
  [ENTITY_TYPES.EQUIPMENT_LISTING]: {
    isKindStrict: true,
    traits: [
      [0.25, nearPrice(dealPrice)],
      [0.25, nearPlace],
      [0.25, sameMake],
      [0.15, sameModel],
      [0.1, nearYear],
    ],
  },
  [ENTITY_TYPES.SPARE_PART]: {
    isKindStrict: true,
    traits: [
      [0.3, sharedShare('compatibleMakes')],
      [0.3, sharedShare('compatibleModels')],
      [0.15, nearPlace],
      [0.1, nearPrice(fieldPrice('price'))],
      [0.1, sharedYears],
      [0.05, same('condition')],
    ],
  },
  [ENTITY_TYPES.CAR_SERVICE]: {
    isKindStrict: true,
    traits: [
      [0.6, nearPlace],
      [0.2, sharedShare('specializations')],
      [0.2, nearPrice(fieldPrice('priceFrom'))],
    ],
  },
  [ENTITY_TYPES.OPERATOR_LISTING]: {
    isKindStrict: true,
    traits: [
      [0.45, sharedShare('equipmentTypes')],
      [0.35, nearPlace],
      [0.2, nearPrice(fieldPrice('dailyRate'))],
    ],
  },
};

/** The weighted share of what the opened ad says about itself that another ad has too, 0 to 1. */
export function similarityOf(
  rules: SimilarSectionRules,
  subject: CardFields,
  other: CardFields,
  context: SimilarContext,
): number {
  let matched = 0;
  let total = 0;
  for (const [weight, match] of rules.traits) {
    const value = match(subject, other, context);
    if (value === null) continue;
    matched += weight * value;
    total += weight;
  }
  return total === 0 ? 0 : matched / total;
}

export interface SimilarCandidate {
  key: string;
  level: SimilarLevel;
  baseScore: number;
  publishedAt: Date;
  card: CardFields;
}

export interface RankedSimilar {
  key: string;
  level: SimilarLevel;
  similarity: number;
  score: number;
}

/** Close ads before related ones, then by score; a tie goes to the newer ad. */
export function rankSimilar(
  rules: SimilarSectionRules,
  subject: CardFields,
  candidates: readonly SimilarCandidate[],
  context: SimilarContext,
): RankedSimilar[] {
  return candidates
    .map((candidate) => {
      const similarity = similarityOf(rules, subject, candidate.card, context);
      const score = SIMILARITY_SHARE * similarity + BASE_SCORE_SHARE * candidate.baseScore;
      return { candidate, similarity, score };
    })
    .sort(
      (a, b) =>
        Number(a.candidate.level === 'related') - Number(b.candidate.level === 'related') ||
        b.score - a.score ||
        b.candidate.publishedAt.getTime() - a.candidate.publishedAt.getTime() ||
        a.candidate.key.localeCompare(b.candidate.key),
    )
    .map(({ candidate, similarity, score }) => ({ key: candidate.key, level: candidate.level, similarity, score }));
}

/** At most `perSeller` ads of one seller, unless the row would be short without the rest. */
export function capPerSeller<T>(ranked: readonly T[], sellerOf: (item: T) => string, limit: number, perSeller: number): T[] {
  const taken = new Map<string, number>();
  const picked = new Set<T>();
  for (const item of ranked) {
    if (picked.size === limit) break;
    const seller = sellerOf(item);
    const count = taken.get(seller) ?? 0;
    if (count >= perSeller) continue;
    taken.set(seller, count + 1);
    picked.add(item);
  }
  for (const item of ranked) {
    if (picked.size === limit) break;
    picked.add(item);
  }
  return ranked.filter((item) => picked.has(item));
}
