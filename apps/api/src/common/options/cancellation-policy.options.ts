export const CANCELLATION_POLICIES = [
  'FLEXIBLE',
  'MODERATE',
  'STRICT',
] as const;

export type CancellationPolicy = (typeof CANCELLATION_POLICIES)[number];

export const CANCELLATION_POLICY_LABELS: Record<CancellationPolicy, string> = {
  FLEXIBLE: 'مرنة',
  MODERATE: 'متوسطة',
  STRICT: 'صارمة',
};
