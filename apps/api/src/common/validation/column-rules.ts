import { ValidateIf } from 'class-validator';

/** Largest amount of a `Decimal(12, 2)` column, the type of every price. */
export const MAX_PRICE = 9_999_999_999.99;

/**
 * The field may be left out of the request, but not sent as null: its column is required.
 * `IsOptional` lets both through, so it is only for the columns that can be empty.
 */
export function IsOmittable(): PropertyDecorator {
  return ValidateIf((_dto: object, sent: unknown) => sent !== undefined);
}
