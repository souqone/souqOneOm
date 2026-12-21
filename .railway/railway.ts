import { defineRailway, github, project, service } from 'railway/iac';
import apiWatchPatterns from './api-watch-patterns.json' with { type: 'json' };

export const partial = 'carone-api';

export default defineRailway(() => {
  const api = service('@carone/api', {
    source: github('souqone/souqOneOm', { branch: 'main', checkSuites: true }),
    build: {
      buildCommand: 'npm run build --workspace=@carone/api',
      buildEnvironment: 'V3',
      builder: 'RAILPACK',
      watchPatterns: [...apiWatchPatterns],
    },
    preDeploy: 'npm exec --workspace=@carone/api -- prisma migrate deploy',
    start: 'node apps/api/dist/main.js',
    healthcheck: '/api/v1/health/live',
    healthcheckTimeout: 300,
    replicas: { sfo: 1 },
    networking: { privateNetworkEndpoint: 'caroneapi' },
  });

  return project('SouqOne(Backend)', {
    variables: { managed: false },
    resources: [api],
  });
});
