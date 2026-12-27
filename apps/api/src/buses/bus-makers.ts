/** A maker of the catalog. An ad may keep either of its names. */
export interface BusMaker {
  id: string;
  name: string;
  nameAr: string;
}

export const namesOfBusMaker = ({ name, nameAr }: BusMaker): string[] => [name, nameAr];

/** The maker of the catalog with this name, in Arabic or in English. */
export function busMakerNamed<Maker extends BusMaker>(catalog: readonly Maker[], name: string): Maker | undefined {
  const asked = name.trim().toLowerCase();
  return catalog.find((maker) => namesOfBusMaker(maker).some((known) => known.toLowerCase() === asked));
}
