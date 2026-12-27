import { ListingType, Prisma } from '@prisma/client';

type Direction = Prisma.SortOrder;
type PriceRange = Prisma.DecimalFilter;
type Slice = { skip: number; take: number };

export interface SortedGroup<Where, OrderBy> {
  where: Where;
  orderBy: OrderBy[];
}

/** Ads that one order can sort. A day's rent is never weighed against a month's or a sale price. */
interface PriceGroup<Where, OrderBy> {
  where: Where;
  orderBy: (direction: Direction) => OrderBy[];
}

interface DealPrice<Where, OrderBy> {
  /** Keeps the ads whose price, as their card writes it, is inside the range. */
  within: (range: PriceRange) => Where;
  groups: PriceGroup<Where, OrderBy>[];
}

export type SectionPrices<Where, OrderBy> = Record<ListingType, DealPrice<Where, OrderBy>>;

/** PostgreSQL counts an empty value as the highest one, so a descending list would open with the ads that have none. */
export const emptyLast = (sort: Direction): Prisma.SortOrderInput => ({ sort, nulls: 'last' });

const byPrice = (direction: Direction) => [{ price: direction }];
/** For the sections whose price may be empty. */
const byPriceEmptyLast = (direction: Direction) => [{ price: emptyLast(direction) }];

/** A sale is refused without a price, so its ads are one group. */
const salePrice = <OrderBy>(orderBy: (direction: Direction) => OrderBy[]) => ({
  within: (price: PriceRange) => ({ price }),
  groups: [{ where: { dealType: ListingType.SALE }, orderBy }],
});

/** A wanted ad may name no price: those follow the ones that do, in both directions. */
const wantedPrice = <NoPrice extends object>(noPrice: NoPrice) => ({
  within: (price: PriceRange) => ({ price }),
  groups: [
    { where: { dealType: ListingType.WANTED, price: { gt: 0 } }, orderBy: byPrice },
    { where: { dealType: ListingType.WANTED, ...noPrice }, orderBy: () => [] },
  ],
});

/** Zero is stored too when only the monthly rent is given. */
const NO_DAILY_RENT = { OR: [{ dailyPrice: null }, { dailyPrice: 0 }] };

/** The card writes the daily rent, and the monthly one when there is no daily. */
const RENT = {
  within: (range: PriceRange) => ({ OR: [{ dailyPrice: range }, { AND: [NO_DAILY_RENT, { monthlyPrice: range }] }] }),
  groups: [
    {
      where: { dealType: ListingType.RENTAL, dailyPrice: { gt: 0 } },
      orderBy: (direction: Direction) => [{ dailyPrice: direction }],
    },
    {
      where: { dealType: ListingType.RENTAL, ...NO_DAILY_RENT },
      orderBy: (direction: Direction) => [{ monthlyPrice: emptyLast(direction) }],
    },
  ],
};

export const CAR_PRICES: SectionPrices<Prisma.ListingWhereInput, Prisma.ListingOrderByWithRelationInput> = {
  SALE: salePrice(byPrice),
  RENTAL: RENT,
  // The column can't be empty, so a wanted car with no budget is stored with the price 0.
  WANTED: wantedPrice({ price: 0 }),
};

export const BUS_PRICES: SectionPrices<Prisma.BusListingWhereInput, Prisma.BusListingOrderByWithRelationInput> = {
  SALE: salePrice(byPriceEmptyLast),
  RENTAL: RENT,
  WANTED: wantedPrice({ OR: [{ price: null }, { price: 0 }] }),
};

export const EQUIPMENT_PRICES: SectionPrices<
  Prisma.EquipmentListingWhereInput,
  Prisma.EquipmentListingOrderByWithRelationInput
> = {
  SALE: salePrice(byPriceEmptyLast),
  RENTAL: RENT,
  WANTED: {
    within: (range) => ({ OR: [{ budgetMax: range }, { budgetMax: null, budgetMin: range }] }),
    groups: [
      {
        where: { dealType: 'WANTED' },
        orderBy: (direction) => [{ budgetMax: emptyLast(direction) }, { budgetMin: emptyLast(direction) }],
      },
    ],
  },
};

const DEAL_TYPE_ORDER: ListingType[] = ['SALE', 'RENTAL', 'WANTED'];

/** What a price filter reads. With no deal type it means sale prices, because a rent is another scale. */
export function priceFilter<Where, OrderBy>(
  prices: SectionPrices<Where, OrderBy>,
  { dealType, min, max }: { dealType?: ListingType; min?: number; max?: number },
): { dealType?: ListingType; where: Where[] } {
  if (!min && !max) return { dealType, where: [] };
  const priced = dealType ?? 'SALE';
  // Zero is how an ad with no price is stored, so it is never inside a range.
  const lowest = min ? { gte: new Prisma.Decimal(min) } : { gt: 0 };
  return { dealType: priced, where: [prices[priced].within({ ...lowest, ...(max && { lte: new Prisma.Decimal(max) }) })] };
}

/** The groups to read one after the other when a list is sorted by price. */
export function priceSortGroups<Where, OrderBy>(
  prices: SectionPrices<Where, OrderBy>,
  { where, dealType, direction }: { where: Where; dealType?: ListingType; direction: Direction },
): SortedGroup<{ AND: Where[] }, OrderBy>[] {
  return (dealType ? [dealType] : DEAL_TYPE_ORDER)
    .flatMap((type) => prices[type].groups)
    .map((group) => ({ where: { AND: [where, group.where] }, orderBy: group.orderBy(direction) }));
}

/** One page of a list made of groups that follow each other, with the total of them all. */
export async function readGroupsInTurn<Group, Row>(
  groups: Group[],
  page: Slice,
  list: { count: (group: Group) => Promise<number>; read: (group: Group, slice: Slice) => Promise<Row[]> },
): Promise<[Row[], number]> {
  if (groups.length === 1) return Promise.all([list.read(groups[0], page), list.count(groups[0])]);

  const counts = await Promise.all(groups.map(list.count));
  const reads: Promise<Row[]>[] = [];
  let before = 0;
  groups.forEach((group, index) => {
    const start = Math.max(page.skip - before, 0);
    const end = Math.min(page.skip + page.take - before, counts[index]);
    if (start < end) reads.push(list.read(group, { skip: start, take: end - start }));
    before += counts[index];
  });
  return [(await Promise.all(reads)).flat(), before];
}
