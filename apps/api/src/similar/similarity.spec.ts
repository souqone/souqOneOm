import { ENTITY_TYPES } from '../common/constants/entity-types.constants';
import { FeedEntityType } from '../home-feed/home-feed.constants';
import {
  capPerSeller,
  CardFields,
  rankSimilar,
  SIMILAR_RULES,
  SimilarCandidate,
  similarityOf,
} from './similarity';

const context = { makerOf: (make: string) => (make === 'هايجر' ? 'higer' : make) };

const likeness = (entityType: FeedEntityType, subject: CardFields, other: CardFields): number =>
  similarityOf(SIMILAR_RULES[entityType], subject, other, context);

const car = {
  dealType: 'SALE',
  make: 'Toyota',
  model: 'Camry',
  bodyType: 'SEDAN',
  year: 2020,
  price: 10_000,
  governorateId: 1,
  wilayaId: 11,
};

describe('similarityOf', () => {
  it('gives an identical ad the full likeness in every section', () => {
    const cards: [FeedEntityType, CardFields][] = [
      [ENTITY_TYPES.LISTING, car],
      [ENTITY_TYPES.BUS_LISTING, { ...car, busType: 'COASTER', capacity: 30, hasContract: false }],
      [ENTITY_TYPES.EQUIPMENT_LISTING, car],
      [
        ENTITY_TYPES.SPARE_PART,
        { ...car, compatibleMakes: ['Toyota'], compatibleModels: ['Camry'], yearFrom: 2018, yearTo: 2022, condition: 'NEW' },
      ],
      [ENTITY_TYPES.CAR_SERVICE, { governorateId: 1, wilayaId: 11, specializations: ['A/C'], priceFrom: 5 }],
      [ENTITY_TYPES.OPERATOR_LISTING, { governorateId: 1, wilayaId: 11, equipmentTypes: ['CRANE'], dailyRate: 30 }],
    ];

    expect(cards.map(([type, card]) => likeness(type, card, card))).toEqual(cards.map(() => 1));
  });

  it('weighs only what the opened ad says, so a blank field costs no one', () => {
    const subject = { make: 'Toyota' };

    expect(likeness(ENTITY_TYPES.LISTING, subject, { make: 'toyota ', model: 'Land Cruiser' })).toBe(1);
    expect(likeness(ENTITY_TYPES.LISTING, subject, { make: 'Nissan' })).toBe(0);
    expect(likeness(ENTITY_TYPES.LISTING, {}, car)).toBe(0);
  });

  it('gives no credit for a model name under another maker', () => {
    const subject = { make: 'Toyota', model: 'Camry' };

    // make .2 of .5 when only the maker matches; nothing when only the model name does.
    expect(likeness(ENTITY_TYPES.LISTING, subject, { make: 'Toyota', model: 'Corolla' })).toBeCloseTo(0.4);
    expect(likeness(ENTITY_TYPES.LISTING, subject, { make: 'Nissan', model: 'Camry' })).toBe(0);
  });

  it('counts a maker written in Arabic as the same maker', () => {
    expect(likeness(ENTITY_TYPES.LISTING, { make: 'Higer' }, { make: 'هايجر' })).toBe(1);
  });

  it.each([
    ['ten percent dearer', { price: 11_000 }, 0.9],
    ['twice the price', { price: 20_000 }, 0],
    ['no price', { price: 0 }, 0],
  ])('scores a sale price by how near it is: %s', (_name, other, expected) => {
    expect(likeness(ENTITY_TYPES.LISTING, { dealType: 'SALE', price: 10_000 }, { dealType: 'SALE', ...other })).toBeCloseTo(expected);
  });

  it.each([
    ['a day against a day', { dailyPrice: 25 }, { dailyPrice: 20 }, 0.8],
    ['a month against a month', { monthlyPrice: 300 }, { monthlyPrice: 300 }, 1],
    ['a month against a day', { dailyPrice: 20 }, { monthlyPrice: 20 }, 0],
  ])('never weighs a rent of one length against another: %s', (_name, subject, other, expected) => {
    const rent = (price: object) => ({ dealType: 'RENTAL', price: 0, ...price });

    expect(likeness(ENTITY_TYPES.LISTING, rent(subject), rent(other))).toBeCloseTo(expected);
  });

  it('reads the budget of a wanted ad', () => {
    const wanted = (fields: object) => ({ dealType: 'WANTED', ...fields });

    expect(likeness(ENTITY_TYPES.EQUIPMENT_LISTING, wanted({ budgetMax: 100 }), wanted({ budgetMin: 100 }))).toBe(1);
  });

  it.each([
    ['the same wilaya', { governorateId: 1, wilayaId: 11 }, 1],
    ['the same governorate', { governorateId: 1, wilayaId: 12 }, 0.6],
    ['another governorate', { governorateId: 2, wilayaId: 21 }, 0],
  ])('scores %s', (_name, other, expected) => {
    expect(likeness(ENTITY_TYPES.CAR_SERVICE, { governorateId: 1, wilayaId: 11 }, other)).toBe(expected);
  });

  it('scores a list by the share of the opened ad it covers', () => {
    const subject = { equipmentTypes: ['CRANE', 'LOADER'] };

    expect(likeness(ENTITY_TYPES.OPERATOR_LISTING, subject, { equipmentTypes: ['CRANE', 'GRADER'] })).toBe(0.5);
  });

  it.each([
    ['overlapping spans', { yearFrom: 2020, yearTo: 2024 }, 1],
    ['an open end that reaches', { yearFrom: 2019 }, 1],
    ['spans apart', { yearFrom: 2021 + 4, yearTo: 2030 }, 0],
    ['no years', {}, 0],
  ])('matches the years a part fits: %s', (_name, other, expected) => {
    expect(likeness(ENTITY_TYPES.SPARE_PART, { yearFrom: 2018, yearTo: 2022 }, other)).toBe(expected);
  });

  it('takes a year eight or more apart as nothing alike', () => {
    expect(likeness(ENTITY_TYPES.LISTING, { year: 2020 }, { year: 2018 })).toBeCloseTo(0.75);
    expect(likeness(ENTITY_TYPES.LISTING, { year: 2020 }, { year: 2005 })).toBe(0);
  });
});

describe('rankSimilar', () => {
  const candidate = (key: string, over: Partial<SimilarCandidate> = {}): SimilarCandidate => ({
    key,
    level: 'close',
    baseScore: 0.5,
    publishedAt: new Date('2026-01-01'),
    card: car,
    ...over,
  });
  const keys = (candidates: SimilarCandidate[]) =>
    rankSimilar(SIMILAR_RULES[ENTITY_TYPES.LISTING], car, candidates, context).map((r) => r.key);

  it('puts close ads before related ones, however high those score', () => {
    expect(keys([candidate('related', { level: 'related', baseScore: 1 }), candidate('close', { baseScore: 0, card: {} })])).toEqual([
      'close',
      'related',
    ]);
  });

  it('counts likeness four times as much as the home score', () => {
    const lookalike = candidate('alike', { baseScore: 0 });
    const popular = candidate('popular', { baseScore: 1, card: { ...car, model: 'Corolla', price: 30_000 } });

    expect(keys([popular, lookalike])).toEqual(['alike', 'popular']);
    expect(rankSimilar(SIMILAR_RULES[ENTITY_TYPES.LISTING], car, [lookalike], context)[0].score).toBeCloseTo(0.8);
  });

  it('breaks a tie by the newer ad, then by key', () => {
    const newer = candidate('newer', { publishedAt: new Date('2026-02-01') });

    expect(keys([candidate('b'), newer, candidate('a')])).toEqual(['newer', 'a', 'b']);
  });
});

describe('capPerSeller', () => {
  const ads = (sellers: string) => [...sellers].map((seller, i) => `${seller}${i}`);
  const sellerOf = (ad: string) => ad[0];

  it('takes two ads of a seller while others can fill the row', () => {
    expect(capPerSeller(ads('aaabc'), sellerOf, 4, 2)).toEqual(['a0', 'a1', 'b3', 'c4']);
  });

  it('keeps the ranked order when it has to take more of one seller', () => {
    expect(capPerSeller(ads('aaab'), sellerOf, 4, 2)).toEqual(['a0', 'a1', 'a2', 'b3']);
  });

  it('stops at the limit', () => {
    expect(capPerSeller(ads('abcd'), sellerOf, 2, 2)).toEqual(['a0', 'b1']);
  });
});
