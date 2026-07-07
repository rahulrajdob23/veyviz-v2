#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-11h-m-operations-ledger-private-db-runtime-ownership.json';
const REPORT_PATH =
  args.get('--report') ??
  'docs/architecture/phase-11h-m-operations-ledger-private-db-runtime-ownership.md';

const REQUIRED_VALUES = {
  phase: '11H-M',
  objective: 'operations-ledger-private-db-runtime-ownership-source-proof',
  sourceMutationPerformed: true,
  liveMutationPerformed: true,
  dbMutationPerformed: false,
  databaseAuthorityProvider: 'mongodb',
  databaseAuthorityCatalogReconciled: true,
  serviceDatabaseEnvSchemaMongo: true,
  operationsLedgerPrivateDbTarget: 'veyviz_operations_ledger',
  operationsLedgerPrivateDbRuntimeCheckImplemented: true,
  operationsLedgerPrivateDbRuntimeCheckMode: 'read-only-runtime',
  operationsLedgerPrivateDbRuntimeOwnership:
    'runtime-readonly-ping-pass-live-rollout-complete',
  operationsLedgerPrivateDbRuntimeOwnershipLive: true,
  operationsLedgerDataMigrationPerformed: false,
  operationsLedgerOutboxImplemented: false,
  analyticsCompatibilityPreserved: true,
  tenantAuthPreserved: true,
  secretValuesPrinted: false,
  tokensPrinted: false,
  storageStatesCommitted: false,
  productionReady: false,
};

const REQUIRED_SOURCE_FRAGMENTS = [
  [
    'libs/data-authority/src/database-authority.ts',
    "serviceId: 'operations-ledger'",
    "provider: 'mongodb'",
    "logicalDatabaseName: 'veyviz_operations_ledger'",
    "'OPERATIONS_LEDGER_MONGO_URI_FILE'",
  ],
  [
    'libs/data-authority/src/service-database-config.ts',
    "'operations-ledger': mongoEnv('OPERATIONS_LEDGER')",
    "'OPERATIONS_LEDGER_MONGO_URI_FILE'",
    "'OPERATIONS_LEDGER_MONGO_PASSWORD_FILE'",
  ],
  [
    'tools/architecture/check-database-authority-catalog.mjs',
    "const mongoServiceIds = ['operations-ledger']",
  ],
  [
    'services/operations-ledger/src/operations-ledger-health.controller.ts',
    'InjectConnection',
    'privateDbRuntimeCheck',
    'this.connection.db.command({ ping: 1 })',
    'private-db-runtime-readonly-ping-pass',
    'private-db-target-mismatch',
  ],
  [
    'services/operations-ledger/src/operations-ledger-source-foundation.spec.mjs',
    'health performs a read-only runtime check against the private Mongo DB',
  ],
  ['services/operations-ledger/package.json', '"@nestjs/platform-express"'],
];

const REQUIRED_BLOCKERS = [
  'operations-ledger data migration proof is not complete',
  'operations-ledger DB-backed outbox and rollback/data recovery evidence remain pending',
];

const REQUIRED_VALIDATIONS = [
  'node --test tools/architecture/check-phase-11h-m-operations-ledger-private-db-runtime-ownership.test.mjs',
  'node tools/architecture/check-phase-11h-m-operations-ledger-private-db-runtime-ownership.mjs',
  'node --test tools/architecture/check-database-authority-catalog.test.mjs',
  'node tools/architecture/check-database-authority-catalog.mjs',
  'pnpm --filter @veyviz/operations-ledger run test',
  'pnpm --filter @veyviz/operations-ledger run build',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const FORBIDDEN_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
  'redis://',
  'rediss://',
  'Bearer ',
  '.eyJ',
];

const errors = [];

function readRequired(path) {
  if (!existsSync(path)) {
    errors.push(`Missing required Phase 11H-M file: ${path}`);
    return '';
  }
  return readFileSync(path, 'utf8');
}

function readJson(path) {
  const source = readRequired(path);
  if (!source) return undefined;
  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${path} is invalid JSON: ${error.message}`);
    return undefined;
  }
}

function requireArrayIncludes(actual, expected, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  for (const value of expected) {
    if (!actual.includes(value)) errors.push(`${label} must include ${JSON.stringify(value)}.`);
  }
}

function scanForbidden(path, source) {
  for (const fragment of FORBIDDEN_FRAGMENTS) {
    if (source.includes(fragment)) errors.push(`${path} contains forbidden fragment: ${fragment}`);
  }
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const artifact = readJson(ARTIFACT_PATH);

if (artifact) {
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    if (artifact[key] !== expected) errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
  requireArrayIncludes(artifact.remainingBlockers, REQUIRED_BLOCKERS, 'remainingBlockers');
  requireArrayIncludes(artifact.validationCommands, REQUIRED_VALIDATIONS, 'validationCommands');
}

for (const [filePath, ...fragments] of REQUIRED_SOURCE_FRAGMENTS) {
  const source = readRequired(filePath);
  for (const fragment of fragments) {
    if (source && !source.includes(fragment)) {
      errors.push(`${filePath} must include ${fragment}.`);
    }
  }
}

for (const fragment of [
  'Phase 11H-M Operations-Ledger Private DB Runtime Ownership',
  '`databaseAuthorityProvider=mongodb`',
  '`operationsLedgerPrivateDbRuntimeCheckImplemented=true`',
  '`operationsLedgerPrivateDbRuntimeOwnership=runtime-readonly-ping-pass-live-rollout-complete`',
  '`operationsLedgerPrivateDbRuntimeOwnershipLive=true`',
  '`operationsLedgerDataMigrationPerformed=false`',
  '`operationsLedgerOutboxImplemented=false`',
  '`productionReady=false`',
]) {
  if (!reportSource.includes(fragment)) errors.push(`${REPORT_PATH} must include: ${fragment}`);
}

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 11H-M operations-ledger private DB runtime ownership check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11H-M operations-ledger private DB runtime ownership check passed.');
