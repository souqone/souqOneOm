import type { FormRule } from './form-rules';

export const PART_RULES: readonly FormRule[] = [
  {
    field: 'yearTo',
    check: { kind: 'notBelow', other: 'yearFrom' },
    code: 'OUT_OF_RANGE',
    message: 'سنة النهاية يجب أن تكون أكبر من أو تساوي سنة البداية',
  },
];
