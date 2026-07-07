#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-11h-o-operations-ledger-live-no-data-migration-proof.json';
const REPORT_PATH =
  args.get('--report') ??
  'docs/architecture/phase-11h-o-operations-ledger-live-no-data-migration-proof.md';

const REQUIRED_VALUES = {
  statusClass: 'runtime-proof',
  liveProofPassed: true,
  terraformBacked: true,
  helmBacked: true,
  manualDriftRemaining: true,
  durableBackportRequired: true,
  liveMutationType: 'diagnostic-only',
  phase: '11H-O',
  objective: 'operations-ledger-live-no-data-migration-proof',
  sourceMutationPerformed: false,
  liveMutationPerformed: false,
  dbMutationPerformed: false,
  runtimeInventoryExecuted: true,
  runtimeInventoryMode: 'live-read-only-inventory',
  runtimeInventoryNamespace: 'veyviz-qa',
  runtimeInventoryService: 'operations-ledger-service',
  runtimeInventoryPrivateDb: 'veyviz_operations_ledger',
  runtimeInventoryTotalRows: 0,
  runtimeInventoryStatus: 'pass-no-data',
  mockNoDataExecutableProofPassed: true,
  mockNoDataExecutableProofDigest:
    'fa9f968d2fa2789aa581eceb651f3cca56880ad706331cd45692a02705baad48',
  customerDataMigrationRequired: false,
  operationsLedgerDataMigrationPerformed: false,
  operationsLedgerOutboxImplemented: false,
  operationsLedgerOutboxReplayProofPassed: false,
  operationsLedgerRollbackRehearsed: false,
  operationsLedgerDataRecoveryRehearsed: false,
  operationsLedgerTrafficSwitchChanged: false,
  analyticsCompatibilityPreserved: true,
  tenantAuthPreserved: true,
  destructiveCommandsAllowed: false,
  requiresExplicitOperatorApprovalForDestructiveMigration: true,
  secretValuesPrinted: false,
  tokensPrinted: false,
  storageStatesCommitted: false,
  rawTenantPayloadsRead: false,
  rawTenantPayloadsCommitted: false,
  dbConnectionStringPrinted: false,
  productionReady: false,
};

const REQUIRED_COLLECTIONS = [
  {
    name: 'operation_events',
    rowCount: 0,
    digest: '5edfd96816a08b6558a45627c28825ea48d5da87461ab45572beb6158242c1cc',
  },
  {
    name: 'operation_audit_entries',
    rowCount: 0,
    digest: '3c0d7b68366b9d835ef86ad5da7f94186633d4b8c9e5cda8819992c9fa29baa9',
  },
  {
    name: 'operation_outbox',
    rowCount: 0,
    digest: '58d7cfca75ee553136a80a513ef9c546da1183a1a36d28adb7ada76f2641bb62',
  },
];

const REQUIRED_BLOCKERS = [
  'operations-ledger DB-backed outbox execution and replay/idempotency proof remain pending',
  'operations-ledger rollback rehearsal has not been executed',
  'operations-ledger data recovery rehearsal has not been executed',
  'operations-ledger Helm/Terraform applied-state reconciliation remains pending because no Helm release owns the live QA workload',
];

const REQUIRED_VALIDATIONS = [
  'node --test tools/architecture/check-phase-11h-o-operations-ledger-live-no-data-migration-proof.test.mjs',
  'node tools/architecture/check-phase-11h-o-operations-ledger-live-no-data-migration-proof.mjs',
  'node tools/architecture/check-phase-11h-n-operations-ledger-migration-rollback-executable-proof.mjs --input artifacts/docs/phase-11h-n-operations-ledger-migration-rollback-no-data-input.json',
  'kubectl -n veyviz-qa exec <operations-ledger-pod> -- node -e <read-only-inventory-proof>',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REPORT_FRAGMENTS = [
  'Phase 11H-O Operations-Ledger Live No-Data Migration Proof',
  '`statusClass=runtime-proof`',
  '`liveProofPassed=true`',
  '`runtimeInventoryMode=live-read-only-inventory`',
  '`runtimeInventoryTotalRows=0`',
  '`customerDataMigrationRequired=false`',
  '`operationsLedgerOutboxImplemented=false`',
  '`operationsLedgerRollbackRehearsed=false`',
  '`durableBackportRequired=true`',
  '`productionReady=false`',
  'no customer-data migration is required for the current runtime state',
  'DB-backed outbox execution and replay/idempotency proof',
  'Helm/Terraform applied-state reconciliation',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
  'secretPayload',
  'mongodb://',
  'mongodb+srv://',
  'postgres://',
  'postgresql://',
  'redis://:',
  'rediss://:',
  'password=',
  'token=',
  'Bearer ',
  'Cookie:',
  'Set-Cookie:',
  'access_token',
  'refresh_token',
  'id_token',
  'private_key',
  'client_secret',
];

const errors = [];

function readRequired(path) {
  if (!existsSync(path)) {
    errors.push(`Missing required Phase 11H-O file: ${path}`);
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
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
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
  if (
    artifact.blocker !==
    'Operations-ledger live no-data inventory parity is proven against the private DB, but DB-backed outbox execution, replay/idempotency proof, rollback rehearsal, data recovery rehearsal, and Helm/Terraform applied-state reconciliation remain pending.'
  ) {
    errors.push('blocker must keep remaining 11H blockers explicit.');
  }
  if (
    JSON.stringify(artifact.runtimeInventoryCollections) !== JSON.stringify(REQUIRED_COLLECTIONS)
  ) {
    errors.push('runtimeInventoryCollections must match the live read-only inventory proof.');
  }
  requireArrayIncludes(artifact.remainingBlockers, REQUIRED_BLOCKERS, 'remainingBlockers');
  requireArrayIncludes(artifact.validationCommands, REQUIRED_VALIDATIONS, 'validationCommands');
}

for (const fragment of REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) errors.push(`${REPORT_PATH} must include: ${fragment}`);
}

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 11H-O operations-ledger live no-data migration proof check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11H-O operations-ledger live no-data migration proof check passed.');
