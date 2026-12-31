import type { FormRule } from './form-rules';

export const OPERATOR_RULES: readonly FormRule[] = [
  {
    field: 'dailyRate',
    check: { kind: 'anyPositive', fields: ['dailyRate', 'hourlyRate'] },
    code: 'REQUIRED',
    message: 'أدخل الأجر اليومي أو الأجر بالساعة',
  },
];
