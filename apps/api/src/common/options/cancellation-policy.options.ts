export const CANCELLATION_POLICIES = [
  'FLEXIBLE',
  'MODERATE',
  'STRICT',
] as const;

export type CancellationPolicy = (typeof CANCELLATION_POLICIES)[number];

// Leave aliases empty for now (D9 is still open).
export const CANCELLATION_POLICY_ALIASES: Record<string, CancellationPolicy> =
  {};
