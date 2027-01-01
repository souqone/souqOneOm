import { ValidateIf } from 'class-validator';
import type { FieldErrorCode } from '../pipes/validation-field-errors';
import { throwFieldValidationError } from '../validation/field-error.helper';

/*
 * The rules of the add and edit forms that depend on more than one value ("a sale needs a price").
 * They are plain data: the services run them, and the form contract publishes them to the app, so
 * each rule is written once. A rule that concerns one value alone stays on its DTO field.
 */

/** Holds when the value of `field` is (or is not) one of the listed ones, or is switched on. */
export type RuleCondition =
  | { field: string; oneOf: readonly string[] }
  | { field: string; noneOf: readonly string[] }
  | { field: string; isOn: true };

export type RuleCheck =
  /** A number above zero. */
  | { kind: 'positive' }
  /** Sent, and not blank text. Zero counts. */
  | { kind: 'filled' }
  /** Text of at least this length once trimmed. */
  | { kind: 'minText'; length: number }
  /** At least one of these numbers is above zero. */
  | { kind: 'anyPositive'; fields: readonly string[] }
  /** A number above zero, unless the `flag` value is switched on. */
  | { kind: 'positiveUnless'; flag: string }
  /** Not below the `other` value, when both are sent. */
  | { kind: 'notBelow'; other: string }
  /** Must stay switched off. */
  | { kind: 'off' };

export interface FormRule {
  /** The field the error is shown under. */
  field: string;
  /** All of them must hold for the rule to apply. */
  when?: readonly RuleCondition[];
  check: RuleCheck;
  code: FieldErrorCode;
  message: string;
}

export type FormValues = Readonly<Record<string, unknown>>;

const isSent = (value: unknown): boolean => value !== undefined && value !== null;

/** `Number` also reads the decimal objects a saved row carries. */
const isPositive = (value: unknown): boolean => Number(value ?? 0) > 0;

function holds(condition: RuleCondition, values: FormValues): boolean {
  const value = values[condition.field];
  if ('isOn' in condition) return value === true;
  const listed = 'oneOf' in condition ? condition.oneOf : condition.noneOf;
  const isListed = typeof value === 'string' && listed.includes(value);
  return 'oneOf' in condition ? isListed : !isListed;
}

function passes({ field, check }: FormRule, values: FormValues): boolean {
  const value = values[field];
  switch (check.kind) {
    case 'positive':
      return isPositive(value);
    case 'filled':
      return isSent(value) && String(value).trim().length > 0;
    case 'minText':
      return typeof value === 'string' && value.trim().length >= check.length;
    case 'anyPositive':
      return check.fields.some((name) => isPositive(values[name]));
    case 'positiveUnless':
      return isPositive(value) || values[check.flag] === true;
    case 'notBelow':
      return !isSent(value) || !isSent(values[check.other]) || Number(value) >= Number(values[check.other]);
    case 'off':
      return value !== true;
  }
}

/** The rules these values break, in the order they are listed. */
export function brokenRules(rules: readonly FormRule[], values: FormValues): FormRule[] {
  return rules.filter(
    (rule) => (rule.when ?? []).every((condition) => holds(condition, values)) && !passes(rule, values),
  );
}

/** Throws the 400 of the first broken rule. */
export function assertFormRules(rules: readonly FormRule[], values: FormValues): void {
  const [broken] = brokenRules(rules, values);
  if (broken) throwFieldValidationError(broken.field, broken.code, broken.message);
}

/**
 * Validates a DTO field only while the condition holds. The condition travels on the function
 * class-validator stores, which is where the form contract reads it.
 */
export function ValidateWhen(condition: RuleCondition): PropertyDecorator {
  const applies = (dto: FormValues) => holds(condition, dto);
  return ValidateIf(Object.assign(applies, { condition }));
}
