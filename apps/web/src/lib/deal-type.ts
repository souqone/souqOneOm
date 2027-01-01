/** The API's `dealType`: what an ad offers, in every section. */
export type DealType = 'SALE' | 'RENTAL' | 'WANTED';

/** What a card or a page labels an ad with: a bus sold with an operating contract has its own label. */
export type DealKind = DealType | 'SALE_WITH_CONTRACT';

export function dealKindOf(ad: { dealType: DealType; hasContract?: boolean }): DealKind {
  return ad.hasContract ? 'SALE_WITH_CONTRACT' : ad.dealType;
}

/** A rental has its own detail page. */
export function adHref(section: 'car' | 'bus' | 'equipment', ad: { id: string; dealType: DealType }): string {
  return ad.dealType === 'RENTAL' ? `/rental/${section}/${ad.id}` : `/sale/${section}/${ad.id}`;
}
