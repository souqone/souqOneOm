import { maxLength, MaxLength, registerDecorator } from 'class-validator';
import { isTrustedImageUrl } from '../utils/image-url.validator';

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
  /** One written entry of a list: a feature, a model, a licence, a speciality. */
  listEntry: 50,
} as const;

/** A text no longer than `max`, refused in words that name it. */
export const MaxTextLength = (max: number, name: string) =>
  MaxLength(max, { message: `${name} يجب ألا يتجاوز ${max} حرفاً` });

const entryTooLong = (name: string) => `كل عنصر في ${name} يجب ألا يتجاوز ${TEXT_LIMITS.listEntry} حرفاً`;

/** Each entry of the list called `name`, no longer than one may be. */
export const MaxEntryLength = (name: string) =>
  MaxLength(TEXT_LIMITS.listEntry, { each: true, message: entryTooLong(name) });

/**
 * The same limit for a list that holds the addresses of uploaded pictures beside the words a person
 * typed: only the words are limited. The addresses are not words, and are long.
 */
export const MaxTypedEntryLength = (name: string) => (target: object, propertyName: string) =>
  registerDecorator({
    name: 'maxTypedEntryLength',
    target: target.constructor,
    propertyName,
    constraints: [TEXT_LIMITS.listEntry],
    options: { each: true, message: entryTooLong(name) },
    validator: {
      validate: (entry: unknown) => isTrustedImageUrl(entry) || maxLength(entry, TEXT_LIMITS.listEntry),
    },
  });
