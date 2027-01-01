import { ItemCondition, PartCategory, PartCondition, ServiceType } from '@prisma/client';
import type { SearchableIndex } from './search-visibility';

/**
 * The words the enum columns of each section can hold. PostgreSQL refuses any other, so a search asks
 * a section only for its own: what it does not have matches none of its ads.
 */
type SectionChoices = Partial<Record<SearchableIndex, readonly string[]>>;

const ITEM_CONDITIONS: readonly string[] = Object.values(ItemCondition);

const CONDITIONS: SectionChoices = {
  listings: ITEM_CONDITIONS,
  buses: ITEM_CONDITIONS,
  equipment: ITEM_CONDITIONS,
  parts: Object.values(PartCondition),
};

const CATEGORIES: SectionChoices = {
  parts: Object.values(PartCategory),
  services: Object.values(ServiceType),
};

const chosenFrom = (choices: readonly string[] = [], asked: string) => choices.filter((choice) => choice === asked);

export function conditionsSearched(indexName: SearchableIndex, asked: string): string[] {
  return chosenFrom(CONDITIONS[indexName], asked);
}

/** In «all», «used» for cars is every condition but new, as the page of the cars reads it. */
export function conditionsOfAll(indexName: SearchableIndex, asked: string): string[] {
  if (indexName === 'listings' && asked === ItemCondition.USED) {
    return ITEM_CONDITIONS.filter((condition) => condition !== ItemCondition.NEW);
  }
  return conditionsSearched(indexName, asked);
}

export function categoriesSearched(indexName: SearchableIndex, asked: string): string[] {
  return chosenFrom(CATEGORIES[indexName], asked);
}
