export const BODY_TYPES = [
  'SEDAN',
  'SUV',
  'HATCHBACK',
  'COUPE',
  'CONVERTIBLE',
  'TRUCK',
  'VAN',
  'WAGON',
] as const;

export type BodyType = (typeof BODY_TYPES)[number];

export const BODY_TYPE_ALIASES: Record<string, BodyType> = {
  PICKUP: 'TRUCK',
};
