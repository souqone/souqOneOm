// Paths that change the @carone/api build. Railway deploys the API only when a commit touches one of them.
export const apiWatchPatterns: readonly string[] = [
  '/apps/api/**',
  '/packages/types/**',
  '/packages/config/**',
  '/package.json',
  '/package-lock.json',
  '/.nvmrc',
];
