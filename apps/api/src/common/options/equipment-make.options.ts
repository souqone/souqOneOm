export const EQUIPMENT_MAKE_KEYS = [
  'Caterpillar',
  'Komatsu',
  'JCB',
  'Bobcat',
  'Volvo',
  'Hitachi',
  'Doosan',
  'SANY',
] as const;

export type EquipmentMakeKey = (typeof EQUIPMENT_MAKE_KEYS)[number];

export const EQUIPMENT_MAKE_LABELS: Record<EquipmentMakeKey, string> = {
  Caterpillar: 'كاتربيلر',
  Komatsu: 'كوماتسو',
  JCB: 'جي سي بي',
  Bobcat: 'بوبكات',
  Volvo: 'فولفو',
  Hitachi: 'هيتاشي',
  Doosan: 'دوسان',
  SANY: 'ساني',
};

/** Trims an equipment make string; returns undefined if empty/blank. No alias mapping. */
export function trimEquipmentMake(raw?: string | null): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
