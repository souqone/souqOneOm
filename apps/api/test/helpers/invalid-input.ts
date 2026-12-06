/**
 * Passes an intentionally invalid runtime value through TypeScript's type checker
 * without using `as any`. Preserves the exact runtime value unchanged.
 */
export function invalidInput<T>(value: unknown, _reason: string): T {
  return value as T;
}
