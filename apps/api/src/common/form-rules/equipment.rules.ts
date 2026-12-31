import type { FormRule } from './form-rules';
import { RENTAL_PRICE_RULE, SALE_PRICE_RULE, notWanted, requiredRule } from './shared-rules';

const namedText = (field: string, message: string): FormRule => ({
  field,
  when: [notWanted],
  check: { kind: 'minText', length: 2 },
  code: 'REQUIRED',
  message,
});

export const EQUIPMENT_RULES: readonly FormRule[] = [
  SALE_PRICE_RULE,
  RENTAL_PRICE_RULE,
  namedText('make', 'الشركة المصنعة مطلوبة'),
  namedText('model', 'الموديل مطلوب'),
  requiredRule('year', 'سنة الصنع مطلوبة', [notWanted]),
  requiredRule('condition', 'حالة المعدة مطلوبة', [notWanted]),
];
