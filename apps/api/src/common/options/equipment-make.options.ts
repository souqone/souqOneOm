export interface EquipmentMakeOption {
  readonly key: string;
  readonly aliases: readonly string[];
}

export const EQUIPMENT_MAKES: readonly EquipmentMakeOption[] = [
  { key: 'Caterpillar', aliases: ['CAT', 'cat', 'كاتربيلر', 'كاتربلر'] },
  { key: 'Komatsu', aliases: ['komatsu', 'كوماتسو'] },
  { key: 'JCB', aliases: ['jcb', 'جي سي بي'] },
  { key: 'Bobcat', aliases: ['bobcat', 'بوبكات'] },
  { key: 'Volvo', aliases: ['volvo', 'فولفو'] },
  { key: 'Hitachi', aliases: ['hitachi', 'هيتاشي'] },
  { key: 'Doosan', aliases: ['doosan', 'دوسان'] },
  { key: 'SANY', aliases: ['sany', 'ساني'] },
] as const;

export const EQUIPMENT_MAKE_OTHER = 'أخرى' as const;

const EQUIPMENT_MAKE_LOOKUP: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  for (const entry of EQUIPMENT_MAKES) {
    map.set(entry.key.toLowerCase(), entry.key);
    for (const alias of entry.aliases) {
      map.set(alias.trim().toLowerCase(), entry.key);
    }
  }
  return map;
})();

/**
 * Normalizes an equipment make input: matches known keys/aliases (case-insensitive, trimmed)
 * and returns the canonical key; otherwise returns the trimmed custom string as-is.
 */
export function normalizeEquipmentMake(raw?: string | null): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return EQUIPMENT_MAKE_LOOKUP.get(trimmed.toLowerCase()) ?? trimmed;
}
