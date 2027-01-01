import type { FormRule } from './form-rules';

/** Shown when a service's top price would be below its lowest price (DTO check and partial edits). */
export const SERVICE_PRICE_RANGE_MESSAGE =
  'السعر الأعلى يجب أن يكون أكبر من أو يساوي السعر الأدنى (priceTo must be >= priceFrom)';

export const SERVICE_RULES: readonly FormRule[] = [
  {
    field: 'priceTo',
    check: { kind: 'notBelow', other: 'priceFrom' },
    code: 'OUT_OF_RANGE',
    message: SERVICE_PRICE_RANGE_MESSAGE,
  },
];
