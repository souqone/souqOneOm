/** @type {import('jest').Config} */
module.exports = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  // Suites on a real PostgreSQL or Redis run with npm run test:db (jest-db.config.js).
  testPathIgnorePatterns: ['/node_modules/', '\\.(db|redis)\\.spec\\.ts$'],
  transform: { '^.+\\.(t|j)s$': 'ts-jest' },
  // expo-server-sdk uses import.meta.url (pure ESM) which cannot run inside
  // Jest's CommonJS environment. Stub it out — it's an external API client
  // and is never the unit under test. The real SDK runs fine at runtime.
  moduleNameMapper: {
    '^expo-server-sdk$': '<rootDir>/__mocks__/expo-server-sdk.ts',
  },
  collectCoverageFrom: ['**/*.(t|j)s'],
  coverageDirectory: '../coverage',
  testEnvironment: 'node',
};


