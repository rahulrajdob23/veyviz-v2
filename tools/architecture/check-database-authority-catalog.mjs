#!/usr/bin/env node
import { readFileSync } from 'node:fs';

const source = readFileSync('libs/data-authority/src/database-authority.ts', 'utf8');

const requiredServices = [
  'alerts',
  'analytics',
  'lpr',
  'operations-ledger',
  'topology',
  'device-identity',
  'runtime-config',
  'watchlist',
  'recordings',
  'reports',
  'forensics',
  'legal',
  'policy-audit',
];

const requiredModes = [
  'shared-dev-database',
  'logical-db-per-service',
  'dedicated-domain-cluster',
  'dedicated-service-cluster',
];

const mongoServiceIds = ['operations-ledger'];
const postgresServiceIds = ['device-identity', 'legal', 'policy-audit'];

const errors = [];

for (const service of requiredServices) {
  if (!source.includes(`serviceId: '${service}'`)) {
    errors.push(`Missing database authority serviceId: ${service}`);
  }
}

for (const mode of requiredModes) {
  if (!source.includes(`'${mode}'`)) {
    errors.push(`Missing database isolation mode: ${mode}`);
  }
}

const productionDefaultMatch = source.match(
  /PRODUCTION_DEFAULT_DATABASE_ISOLATION[\s\S]*?=\s*'([^']+)'/,
);
const developmentDefaultMatch = source.match(/DEVELOPMENT_DATABASE_ISOLATION[\s\S]*?=\s*'([^']+)'/);

if (productionDefaultMatch?.[1] !== 'logical-db-per-service') {
  errors.push('Production default database isolation must be logical-db-per-service.');
}

if (developmentDefaultMatch?.[1] !== 'shared-dev-database') {
  errors.push('Development compatibility isolation must be shared-dev-database.');
}

if (productionDefaultMatch?.[1] === 'shared-dev-database') {
  errors.push('shared-dev-database must not be the production default.');
}

for (const service of postgresServiceIds) {
  const pattern = new RegExp(`serviceId: '${service}'[\\s\\S]*?provider: 'postgresql'`);
  if (!pattern.test(source)) {
    errors.push(`${service} must use postgresql in the target authority catalog.`);
  }
}

for (const service of mongoServiceIds) {
  const pattern = new RegExp(`serviceId: '${service}'[\\s\\S]*?provider: 'mongodb'`);
  if (!pattern.test(source)) {
    errors.push(`${service} must use mongodb in the target authority catalog.`);
  }
}

if (!/serviceId: 'forensics'[\s\S]*?provider: 'postgresql'/.test(source)) {
  errors.push('forensics must remain modeled as postgresql.');
}

if (!source.includes('logicalDatabaseName')) {
  errors.push('Catalog must include logicalDatabaseName.');
}

if (!source.includes('secretRefs')) {
  errors.push('Catalog must include secretRefs.');
}

if (errors.length) {
  console.error('database authority catalog check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('database authority catalog check PASSED');
console.log(`- required services: ${requiredServices.length}`);
console.log(`- required isolation modes: ${requiredModes.length}`);
console.log(`- mongodb target authorities: ${mongoServiceIds.length}`);
console.log(`- postgresql target authorities: ${postgresServiceIds.length + 1}`);
