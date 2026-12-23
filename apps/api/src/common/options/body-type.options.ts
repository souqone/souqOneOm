export const BODY_TYPES = [
  'SEDAN',
  'SUV',
  'HATCHBACK',
  'COUPE',
  'TRUCK',
  'VAN',
  'WAGON',
] as const;

export type BodyType = (typeof BODY_TYPES)[number];

export const BODY_TYPE_LABELS: Record<BodyType, string> = {
  SEDAN: 'سيدان',
  SUV: 'دفع رباعي (SUV)',
  HATCHBACK: 'هاتشباك',
  COUPE: 'كوبيه',
  TRUCK: 'بيك أب',
  VAN: 'فان',
  WAGON: 'واجون',
};
