/** Oman is UTC+4 all year (no daylight saving). */
const OMAN_OFFSET_MS = 4 * 60 * 60 * 1000;

/**
 * The listing_daily_stats day for a moment, in Oman time (plan G17), as
 * YYYY-MM-DD.
 */
export function omanStatDay(at: Date): string {
  return new Date(at.getTime() + OMAN_OFFSET_MS).toISOString().slice(0, 10);
}
