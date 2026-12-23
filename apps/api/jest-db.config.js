const base = require('./jest.config');

/**
 * Suites that need a real local PostgreSQL or Redis (*.db.spec.ts, *.redis.spec.ts).
 * Run with npm run test:db; each suite fails, never skips, when its service is missing.
 */
/** @type {import('jest').Config} */
module.exports = {
  ...base,
  testRegex: '.*\\.(db|redis)\\.spec\\.ts$',
  testPathIgnorePatterns: ['/node_modules/'],
};
