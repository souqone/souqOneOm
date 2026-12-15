import { SetMetadata } from '@nestjs/common';

export const REQUIRE_CLIENT_CONTRACT_KEY = 'requireClientContract';

/**
 * Marks a route handler as requiring a valid X-Client-Contract header >= MIN_CLIENT_CONTRACT.
 * Missing or outdated versions receive HTTP 426 Upgrade Required.
 */
export const RequireClientContract = () =>
  SetMetadata(REQUIRE_CLIENT_CONTRACT_KEY, true);
