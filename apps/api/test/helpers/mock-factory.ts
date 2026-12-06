/**
 * Typed mock utilities for unit and integration specs.
 * Intentionally provides NO auto-returning default implementations so unconfigured
 * mock calls remain `undefined` / fail visibly (D-463 safety rule).
 */

export type DeepPartial<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends Array<infer U>
    ? Array<DeepPartial<U>>
    : T extends object
      ? { [K in keyof T]?: DeepPartial<T[K]> }
      : T;

/**
 * Wraps a partial mock object as the target service/client type `T`.
 * Does not fabricate default return values for omitted methods.
 */
export function createTypedMock<T extends object>(overrides: DeepPartial<T> = {} as DeepPartial<T>): T {
  return overrides as unknown as T;
}

/**
 * Wraps a partial Prisma mock object as `T` (typically `PrismaService`).
 */
export function createMockPrisma<T extends object>(models: DeepPartial<T> | Record<string, unknown>): T {
  return models as unknown as T;
}
