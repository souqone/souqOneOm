export const DEFAULT_MIN_CLIENT_CONTRACT = 3;

export const HTTP_STATUS_UPGRADE_REQUIRED = 426;

export const CLIENT_CONTRACT_HEADER = 'x-client-contract';

export const CLIENT_CONTRACT_UPGRADE_MESSAGE =
  'نسخة التطبيق قديمة. حدّث التطبيق علشان تكمل.';

/** The contract number an X-Client-Contract header carries, or null when it is missing or not a number. */
export function readClientContract(header: string | string[] | undefined): number | null {
  const value = (Array.isArray(header) ? header[0] : header)?.trim() ?? '';
  return /^\d+$/.test(value) ? Number.parseInt(value, 10) : null;
}

/**
 * Reads MIN_CLIENT_CONTRACT from environment config, falling back to DEFAULT_MIN_CLIENT_CONTRACT.
 */
export function getMinClientContract(): number {
  const raw = process.env.MIN_CLIENT_CONTRACT;
  if (!raw) return DEFAULT_MIN_CLIENT_CONTRACT;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return DEFAULT_MIN_CLIENT_CONTRACT;
  }
  return parsed;
}
