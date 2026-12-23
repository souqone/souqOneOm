export const WARRANTY_DURATIONS = [
  'ONE_MONTH',
  'THREE_MONTHS',
  'SIX_MONTHS',
  'ONE_YEAR',
  'TWO_YEARS',
] as const;

export type WarrantyDurationOption = (typeof WARRANTY_DURATIONS)[number];

export const WARRANTY_DURATION_LABELS: Record<
  WarrantyDurationOption,
  string
> = {
  ONE_MONTH: 'شهر واحد',
  THREE_MONTHS: '3 أشهر',
  SIX_MONTHS: '6 أشهر',
  ONE_YEAR: 'سنة',
  TWO_YEARS: 'سنتين',
};

export const PART_QUANTITIES = [
  'ONE',
  'TWO_TO_FIVE',
  'SIX_TO_TEN',
  'ELEVEN_TO_TWENTY',
  'TWENTY_TO_FIFTY',
  'FIFTY_TO_HUNDRED',
  'OVER_HUNDRED',
] as const;

export type PartQuantityOption = (typeof PART_QUANTITIES)[number];

export const PART_QUANTITY_LABELS: Record<PartQuantityOption, string> = {
  ONE: '1',
  TWO_TO_FIVE: '2 - 5',
  SIX_TO_TEN: '6 - 10',
  ELEVEN_TO_TWENTY: '11 - 20',
  TWENTY_TO_FIFTY: '21 - 50',
  FIFTY_TO_HUNDRED: '51 - 100',
  OVER_HUNDRED: 'أكثر من 100',
};

export const COMPATIBLE_VEHICLE_TYPES = ['CAR', 'BUS', 'EQUIPMENT'] as const;

export type CompatibleVehicleTypeOption =
  (typeof COMPATIBLE_VEHICLE_TYPES)[number];

export const COMPATIBLE_VEHICLE_TYPE_LABELS: Record<
  CompatibleVehicleTypeOption,
  string
> = {
  CAR: 'سيارات',
  BUS: 'باصات',
  EQUIPMENT: 'معدات',
};

export const WORKING_DAYS = [
  'السبت',
  'الأحد',
  'الاثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
  'الجمعة',
] as const;

export type WorkingDayOption = (typeof WORKING_DAYS)[number];
