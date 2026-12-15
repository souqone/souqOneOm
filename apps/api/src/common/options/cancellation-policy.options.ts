export const CANCELLATION_POLICIES = [
  'FLEXIBLE',
  'MODERATE',
  'STRICT',
] as const;

export type CancellationPolicy = (typeof CANCELLATION_POLICIES)[number];

// D9 is decided: legacy FREE is cleared to null in the service, so there is no FREE alias.
export const CANCELLATION_POLICY_ALIASES: Record<string, CancellationPolicy> =
  {};
