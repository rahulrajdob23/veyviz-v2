#!/usr/bin/env node

import { readFileSync } from 'node:fs';

const owners = {
  ALERTS: 'services/alerts/src/config/mongo.module.ts',
  ANALYTICS: 'services/analytics/src/config/mongo.module.ts',
  INTEGRATIONS: 'services/integration-dispatcher/src/main.mjs',
  IAM: 'services/iam/src/config/mongo.module.ts',
  LEGAL: 'services/legal/src/config/mongo.module.ts',
  LPR: 'services/lpr/src/config/lpr-mongo.module.ts',
  OPERATIONS_LEDGER: 'services/operations-ledger/src/config/operations-ledger-mongo.module.ts',
  RECORDINGS: 'services/recordings/src/config/mongo.module.ts',
  REPORTS: 'services/reports/src/config/mongo.module.ts',
  REDIS_PUBLISHER_LIFECYCLE:
    'services/redis-publisher-lifecycle/src/config/redis-publisher-mongo.module.ts',
  RUNTIME_CONFIG: 'services/runtime-config-controller/src/topology-source.ts',
  TOPOLOGY: 'services/topology/src/config/mongo.module.ts',
  WATCHLIST: 'services/watchlist/src/config/mongo.module.ts',
};

const errors = [];
for (const [prefix, file] of Object.entries(owners)) {
  const source = readFileSync(file, 'utf8');
  if (!source.includes(`${prefix}_MONGO_`) && !source.includes(`envPrefix: '${prefix}'`)) {
    errors.push(`${file}: missing ${prefix} service authority variables`);
  }
  if (/process\.env\.MONGO_(?:URI|URI_FILE|DB)\b/.test(source)) {
    errors.push(`${file}: generic process.env Mongo fallback remains`);
  }
  if (/['"]MONGO_(?:URI|URI_FILE|DB)['"]/.test(source)) {
    errors.push(`${file}: generic Mongo fallback key remains`);
  }
}

const sharedResolver = readFileSync('libs/shared/src/config/service-mongo.ts', 'utf8');
if (!sharedResolver.includes('Generic MONGO_URI fallback is forbidden in production')) {
  errors.push('shared resolver does not fail closed in production');
}

for (const dockerfile of ['services/legal/Dockerfile', 'services/lpr/Dockerfile']) {
  const source = readFileSync(dockerfile, 'utf8');
  if (
    !source.includes('COPY libs/shared ./libs/shared') ||
    !source.includes('@veyviz/shared build')
  ) {
    errors.push(
      `${dockerfile}: shared authority resolver is not reproducibly built into the image`,
    );
  }
}

for (const template of [
  'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
  'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
]) {
  const source = readFileSync(template, 'utf8');
  for (const prefix of [
    'ALERTS',
    'ANALYTICS',
    'INTEGRATIONS',
    'OPERATIONS_LEDGER',
    'RECORDINGS',
    'REPORTS',
    'RUNTIME_CONFIG',
    'TOPOLOGY',
    'WATCHLIST',
  ]) {
    if (!source.includes(`${prefix}_MONGO_`)) {
      errors.push(`${template}: missing ${prefix} runtime authority wiring`);
    }
  }
}

const extractedOwnerTemplate = readFileSync(
  'deploy/helm/veyviz-hub/templates/extracted-owner-services.yaml',
  'utf8',
);
for (const prefix of ['IAM', 'REDIS_PUBLISHER_LIFECYCLE']) {
  if (!extractedOwnerTemplate.includes(`${prefix}_MONGO_`)) {
    errors.push(`extracted owner Helm template: missing ${prefix} runtime authority wiring`);
  }
}

if (errors.length) {
  console.error('Mongo shared fallback closure FAILED');
  errors.forEach((error) => console.error(`- ${error}`));
  process.exit(1);
}

console.log(
  `Mongo shared fallback closure PASSED: ${Object.keys(owners).length} owners fail closed`,
);
