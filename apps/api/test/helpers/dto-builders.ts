import { DeepPartial } from './mock-factory';

/**
 * Casts a partial DTO object to `T` for tests that exercise a subset of DTO fields.
 */
export function partialDto<T extends object>(fields: DeepPartial<T>): T {
  return fields as unknown as T;
}

/**
 * Casts a partial entity/record fixture to `T` for mocked repository responses.
 */
export function partialEntity<T extends object>(fields: DeepPartial<T>): T {
  return fields as unknown as T;
}
