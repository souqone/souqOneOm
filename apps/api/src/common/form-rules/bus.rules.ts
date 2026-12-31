import { BUS_CONTRACT_INVALID_MESSAGE } from '../options';
import type { FormRule, RuleCondition } from './form-rules';
import { RENTAL_PRICE_RULE, SALE_PRICE_RULE, forSale, notNew, requiredRule } from './shared-rules';

const withContract: RuleCondition = { field: 'hasContract', isOn: true };

const contractAmount = (field: string, message: string): FormRule => ({
  field,
  when: [withContract],
  check: { kind: 'positive' },
  code: 'REQUIRED',
  message,
});

export const BUS_RULES: readonly FormRule[] = [
  {
    field: 'hasContract',
    when: [{ field: 'dealType', noneOf: ['SALE'] }],
    check: { kind: 'off' },
    code: 'INVALID_CHOICE',
    message: BUS_CONTRACT_INVALID_MESSAGE,
  },
  SALE_PRICE_RULE,
  requiredRule('condition', 'حالة الباص مطلوبة لإعلانات البيع', [forSale]),
  RENTAL_PRICE_RULE,
  requiredRule('mileage', 'الممشى مطلوب للباصات غير الجديدة', [notNew]),
  requiredRule('contractType', 'نوع العقد مطلوب عند اختيار بيع مع عقد تشغيل', [withContract]),
  requiredRule('contractClient', 'جهة العقد مطلوبة عند اختيار بيع مع عقد تشغيل', [withContract]),
  contractAmount('contractMonthly', 'القيمة الشهرية للعقد مطلوبة عند اختيار بيع مع عقد تشغيل'),
  contractAmount('contractDuration', 'المدة المتبقية للعقد مطلوبة عند اختيار بيع مع عقد تشغيل'),
];
