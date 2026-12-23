export const MAX_IMAGES_BY_SECTION = {
  buses: 10,
  cars: 20,
  equipment: 10,
  parts: 10,
  services: 10,
} as const;

export type ImageLimitsSection = keyof typeof MAX_IMAGES_BY_SECTION;
