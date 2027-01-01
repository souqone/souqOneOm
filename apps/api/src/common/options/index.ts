export * from './body-type.options';
export * from './deal-type.options';
export * from './drive-type.options';
export * from './cancellation-policy.options';
export * from './service-specializations.options';
export * from './equipment-make.options';
export * from './part-service.options';
export * from './image-limits.options';
export * from './listing-year.options';

/**
 * Strictly validates a raw option value against an allowed contract list.
 * No aliases, no case coercion, no legacy mapping — returns the exact key or null.
 */
export function matchContractOption<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }

  return (allowed as readonly string[]).includes(trimmed) ? (trimmed as T) : null;
}
