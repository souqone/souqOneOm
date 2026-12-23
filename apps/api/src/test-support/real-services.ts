/**
 * Suites named *.db.spec.ts and *.redis.spec.ts run against a real local
 * PostgreSQL or Redis, through `npm run test:db` (CI runs it in the API Unit
 * Tests job). `npm test` leaves them out by name (jest.config.js), so they are
 * never skipped: when the service they need is missing they fail with a clear
 * message instead.
 */
export function requireLocalDb<T>(config: T | null, suite: string): T {
  if (config === null) {
    throw new Error(
      `${suite} needs a local PostgreSQL: set DATABASE_URL to a localhost database and run npm run test:db.`,
    );
  }
  return config;
}

export function requireRedisTestUrl(suite: string): string {
  const url = process.env.REDIS_TEST_URL;
  if (!url) {
    throw new Error(`${suite} needs a real Redis: set REDIS_TEST_URL (for example redis://localhost:6379/15) and run npm run test:db.`);
  }
  return url;
}
