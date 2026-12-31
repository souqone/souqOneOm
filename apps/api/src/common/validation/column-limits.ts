import { MaxLength } from 'class-validator';

/** Largest value of a PostgreSQL `integer` column. */
export const MAX_INT = 2_147_483_647;

/** The longest text each of these fields takes; their columns set no limit of their own. */
export const TEXT_LIMITS = {
  vehicleName: 50,
  plateNumber: 20,
  contractClient: 100,
  partNumber: 50,
  address: 200,
  website: 200,
  /** One entry of a features list. */
  feature: 50,
} as const;

/** A text no longer than `max`, refused in words that name it. */
export const MaxTextLength = (max: number, name: string) =>
  MaxLength(max, { message: `${name} يجب ألا يتجاوز ${max} حرفاً` });

/** Each entry of a features list, no longer than one may be. */
export const MaxFeatureLength = () =>
  MaxLength(TEXT_LIMITS.feature, { each: true, message: `كل ميزة يجب ألا تتجاوز ${TEXT_LIMITS.feature} حرفاً` });
