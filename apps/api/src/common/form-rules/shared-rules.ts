import type { FormRule, RuleCondition } from './form-rules';

export const forSale: RuleCondition = { field: 'dealType', oneOf: ['SALE'] };
export const forRental: RuleCondition = { field: 'dealType', oneOf: ['RENTAL'] };
export const forWanted: RuleCondition = { field: 'dealType', oneOf: ['WANTED'] };
export const notWanted: RuleCondition = { field: 'dealType', noneOf: ['WANTED'] };
export const notNew: RuleCondition = { field: 'condition', noneOf: ['NEW'] };

export const SALE_PRICE_RULE: FormRule = {
  field: 'price',
  when: [forSale],
  check: { kind: 'positive' },
  code: 'OUT_OF_RANGE',
  message: 'السعر مطلوب ويجب أن يكون أكبر من صفر لإعلانات البيع',
};

export const RENTAL_PRICE_RULE: FormRule = {
  field: 'dailyPrice',
  when: [forRental],
  check: { kind: 'anyPositive', fields: ['dailyPrice', 'monthlyPrice'] },
  code: 'REQUIRED',
  message: 'سعر الإيجار اليومي أو الشهري مطلوب لإعلانات الإيجار',
};

/** A field that must be filled whenever its conditions hold. */
export function requiredRule(field: string, message: string, when: readonly RuleCondition[]): FormRule {
  return { field, when, check: { kind: 'filled' }, code: 'REQUIRED', message };
}
