import type { FormRule } from './form-rules';

// An ad needs one of the two rates. Without either, both fields are asked for.
export const OPERATOR_RULES: readonly FormRule[] = (['dailyRate', 'hourlyRate'] as const).map((field) => ({
  field,
  check: { kind: 'anyPositive', fields: ['dailyRate', 'hourlyRate'] },
  code: 'REQUIRED',
  message: 'أدخل الأجر اليومي أو الأجر بالساعة',
}));
