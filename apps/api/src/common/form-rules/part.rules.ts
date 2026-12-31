import type { FormRule } from './form-rules';
import { requiredRule } from './shared-rules';

export const PART_RULES: readonly FormRule[] = [
  {
    field: 'yearTo',
    check: { kind: 'notBelow', other: 'yearFrom' },
    code: 'OUT_OF_RANGE',
    message: 'سنة النهاية يجب أن تكون أكبر من أو تساوي سنة البداية',
  },
  requiredRule('warrantyDuration', 'مدة الضمان مطلوبة عند وجود ضمان', [{ field: 'hasWarranty', isOn: true }]),
];
