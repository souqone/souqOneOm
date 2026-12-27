import { ListingType, Prisma } from '@prisma/client';
import {
  BUS_PRICES,
  CAR_PRICES,
  EQUIPMENT_PRICES,
  SectionPrices,
  SortedGroup,
  priceFilter,
  priceSortGroups,
} from '../common/utils/list-price.util';
import type { SearchQueryDto } from './dto/search-query.dto';
import type { IndexName } from './search-visibility';

/** A PostgreSQL condition on the rows of a section. */
export type Condition = Record<string, unknown>;

/** The sections whose ads have a price of their own for each deal type: a rent is not in the sale column. */
const DEAL_PRICES: Partial<Record<IndexName, SectionPrices<Condition, Condition>>> = {
  listings: CAR_PRICES,
  buses: BUS_PRICES,
  equipment: EQUIPMENT_PRICES,
};

const PRICE_SORTS: Partial<Record<string, Prisma.SortOrder>> = { 'price:asc': 'asc', 'price:desc': 'desc' };

/** What a search asks of the prices of one index, as the list of that section reads the same range. */
export function searchedPrice(
  indexName: IndexName,
  priceField: string | null,
  { dealType, minPrice: min, maxPrice: max }: SearchQueryDto,
): { dealType?: ListingType; where: Condition[] } {
  const prices = DEAL_PRICES[indexName];
  if (prices) return priceFilter(prices, { dealType, min, max });
  if (!priceField || (min === undefined && max === undefined)) return { dealType, where: [] };
  const range = { ...(min !== undefined && { gte: min }), ...(max !== undefined && { lte: max }) };
  return { dealType, where: [{ [priceField]: range }] };
}

/** True when the ads are asked for by price in a section where one column does not hold every price. */
export function isSortedByDealPrice(indexName: IndexName, { sortBy }: SearchQueryDto): boolean {
  return indexName in DEAL_PRICES && Boolean(sortBy && PRICE_SORTS[sortBy]);
}

/** The groups that list reads one after the other when it is sorted by price; null for any other order. */
export function dealPriceGroups(
  indexName: IndexName,
  { sortBy }: SearchQueryDto,
  { where, dealType }: { where: Condition; dealType?: ListingType },
): SortedGroup<Condition, Condition>[] | null {
  const prices = DEAL_PRICES[indexName];
  const direction = sortBy && PRICE_SORTS[sortBy];
  return prices && direction ? priceSortGroups(prices, { where, dealType, direction }) : null;
}

const MEILI_COMPARISONS = { gt: '>', gte: '>=', lte: '<=' } as const satisfies Partial<
  Record<keyof Prisma.DecimalFilter, string>
>;

function meiliFieldFilter(field: string, wanted: unknown): string {
  // A document may hold an empty value or lack the attribute; both are the empty column of the row.
  if (wanted === null) return `(${field} IS NULL OR ${field} NOT EXISTS)`;
  if (typeof wanted === 'number') return `${field} = ${wanted}`;
  return Object.entries(wanted as Record<keyof typeof MEILI_COMPARISONS, Prisma.Decimal | number>)
    .map(([comparison, value]) => `${field} ${MEILI_COMPARISONS[comparison as keyof typeof MEILI_COMPARISONS]} ${value}`)
    .join(' AND ');
}

/** A price condition of the lists as a Meilisearch filter, so that the rule is written once. */
export function meiliPriceFilter(condition: Condition): string {
  return Object.entries(condition)
    .map(([key, wanted]) =>
      key === 'OR' || key === 'AND'
        ? `(${(wanted as Condition[]).map(meiliPriceFilter).join(` ${key} `)})`
        : meiliFieldFilter(key, wanted),
    )
    .join(' AND ');
}
