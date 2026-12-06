/**
 * Terms of Service version and rollout flags (D-B32).
 *
 * Flags default to FALSE so deploying the backend ahead of Mobile PR 6
 * does not break or lock out users on already-shipped app versions.
 */
export const CURRENT_TERMS_VERSION = '2026-12-01';

export function isRequireTermsOnRegisterEnabled(): boolean {
  return process.env.REQUIRE_TERMS_ON_REGISTER === 'true';
}

export function isEnforceTermsGateEnabled(): boolean {
  return process.env.ENFORCE_TERMS_GATE === 'true';
}

export function isRequireAgeConfirmationOnRegisterEnabled(): boolean {
  return process.env.REQUIRE_AGE_CONFIRMATION_ON_REGISTER === 'true';
}
