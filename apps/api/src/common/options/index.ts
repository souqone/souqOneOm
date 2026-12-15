export * from './body-type.options';
export * from './drive-type.options';
export * from './cancellation-policy.options';
export * from './service-specializations.options';
export * from './equipment-make.options';

const ARABIC_CHAR_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

/**
 * Normalizes a raw option input against an allowed list and optional aliases.
 * Trims whitespace, uppercases non-Arabic strings, applies aliases, and
 * returns null if the resulting value is not in `allowed`.
 */
export function normalizeOption<T extends string>(
  value: unknown,
  allowed: readonly T[],
  aliases?: Record<string, T>,
): T | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const candidate = ARABIC_CHAR_REGEX.test(trimmed)
    ? trimmed
    : trimmed.toUpperCase();

  const mapped =
    aliases && Object.prototype.hasOwnProperty.call(aliases, candidate)
      ? aliases[candidate]
      : candidate;

  return (allowed as readonly string[]).includes(mapped) ? (mapped as T) : null;
}
