/**
 * Oldest manufacturing year each section accepts on create and update.
 * Published in options-contract.json (minListingYear) so the app reads the same values.
 * The newest year is the current year + 1 (see common/validation/listing-year.ts).
 */
export const MIN_LISTING_YEAR_BY_SECTION = {
  buses: 1970,
  cars: 1900,
  equipment: 1970,
  parts: 1900,
} as const;

export type ListingYearSection = keyof typeof MIN_LISTING_YEAR_BY_SECTION;

export function minListingYearMessage(section: ListingYearSection): string {
  return `سنة الصنع يجب أن تكون ${MIN_LISTING_YEAR_BY_SECTION[section]} أو أحدث`;
}
