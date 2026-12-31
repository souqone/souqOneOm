import type { FormRule } from './form-rules';
import {
  RENTAL_PRICE_RULE,
  SALE_PRICE_RULE,
  forWanted,
  notNew,
  notWanted,
  requiredRule,
} from './shared-rules';

export const CAR_RULES: readonly FormRule[] = [
  SALE_PRICE_RULE,
  RENTAL_PRICE_RULE,
  {
    field: 'price',
    when: [forWanted],
    check: { kind: 'positiveUnless', flag: 'isPriceNegotiable' },
    code: 'REQUIRED',
    message: 'السعر مطلوب أو يجب تحديد قابلية التفاوض لإعلانات المطلوب',
  },
  requiredRule('condition', 'حالة السيارة مطلوبة', [notWanted]),
  requiredRule('fuelType', 'نوع الوقود مطلوب', [notWanted]),
  requiredRule('bodyType', 'نوع الهيكل مطلوب', [notWanted]),
  requiredRule('driveType', 'نظام الدفع مطلوب', [notWanted]),
  requiredRule('transmission', 'ناقل الحركة مطلوب', [notWanted]),
  requiredRule('exteriorColor', 'اللون الخارجي مطلوب', [notWanted]),
  requiredRule('mileage', 'الممشى مطلوب للسيارات غير الجديدة', [notWanted, notNew]),
];
