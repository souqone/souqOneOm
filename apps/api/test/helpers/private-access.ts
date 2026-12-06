/**
 * Reads a private field on a test subject when no public API exposes that internal state
 * (e.g. verifying internal Map cleanup in ChatGateway.disconnectUser).
 */
export function readPrivateField<TResult>(instance: object, key: string): TResult {
  return (instance as unknown as Record<string, TResult>)[key];
}
