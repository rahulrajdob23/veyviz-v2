#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-11h-u-operations-ledger-data-recovery-rehearsal.json';
const REPORT_PATH =
  args.get('--report') ??
  'docs/architecture/phase-11h-u-operations-ledger-data-recovery-rehearsal.md';

const REQUIRED_VALUES = {
  statusClass: 'runtime-proof',
  liveProofPassed: true,
  terraformBacked: true,
  helmBacked: true,
  manualDriftRemaining: true,
  durableBackportRequired: true,
  liveMutationType: 'diagnostic-convergence-step',
  phase: '11H-U',
  objective: 'operations-ledger-data-recovery-rehearsal',
  liveMutationPerformed: true,
  dbMutationPerformed: true,
  operationsLedgerDataRecoveryRehearsed: true,
  operationsLedgerRecoveryMode: 'live-synthetic-data-recovery-proof',
  operationsLedgerRecoveryPrivateDb: 'veyviz_operations_ledger',
  operationsLedgerRecoveryCollection: 'operation_events',
  operationsLedgerRecoverySyntheticId: 'phase-11h-u-data-recovery-proof',
  operationsLedgerRecoveryPayloadStoredAsDigestOnly: true,
  operationsLedgerRecoveryPayloadDigest:
    'c2221fd9768400a06b55356d2dc5d9ba9668e65cdc331ee4378c3b1b6b6ee82e',
  operationsLedgerRecoveryBaselineSyntheticRows: 0,
  operationsLedgerRecoverySyntheticInserted: true,
  operationsLedgerRecoverySnapshotCaptured: true,
  operationsLedgerRecoveryDeleteVerified: true,
  operationsLedgerRecoveryRestored: true,
  operationsLedgerRecoveryRestoredDigestVerified: true,
  operationsLedgerRecoveryCleanupPerformed: true,
  operationsLedgerPostRecoveryInventoryTotalRows: 0,
  operationsLedgerPostRecoveryInventoryStatus: 'pass-zero-row-cleanup',
  operationsLedgerRollbackRehearsalCarriedForward: true,
  operationsLedgerOutboxRuntimeReplayProofCarriedForward: true,
  operationsLedgerDataMigrationPerformed: false,
  operationsLedgerTrafficSwitchChanged: false,
  analyticsCompatibilityPreserved: true,
  tenantAuthPreserved: true,
  helmAppliedStateReconciled: false,
  terraformAppliedStateReconciled: false,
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
    digest: '9357c309c65967277e5ac50624b2856b204d0ec7b63755df26dfe30118fd6b67',
  },
  {
    name: 'operation_audit_entries',
    rowCount: 0,
    digest: 'cbd4c7175a068b2a49643e930f7eca494f3fe196250303707b004898ec468bed',
  },
  {
    name: 'operation_outbox',
    rowCount: 0,
    digest: 'acf61b25fddb654a501808a4310b8c72d2e810f6cde7473674b51bd91188babb',
  },
];
const REQUIRED_BLOCKERS = [
  'operations-ledger Helm/Terraform applied-state reconciliation remains pending because live proof used direct runtime commands',
  'operations-ledger traffic switch/data migration closure remains outside this synthetic data recovery proof',
];
const REQUIRED_VALIDATIONS = [
  'node --test tools/architecture/check-phase-11h-u-operations-ledger-data-recovery-rehearsal.test.mjs',
  'node tools/architecture/check-phase-11h-u-operations-ledger-data-recovery-rehearsal.mjs',
  'node tools/architecture/check-phase-11h-t-operations-ledger-rollback-rehearsal.mjs',
  'node tools/architecture/check-phase-11h-q-operations-ledger-outbox-runtime-proof.mjs',
  'pnpm --filter @veyviz/operations-ledger run test',
  'pnpm --filter @veyviz/operations-ledger run build',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];
const REPORT_FRAGMENTS = [
  'Phase 11H-U Operations-Ledger Data Recovery Rehearsal',
  '`statusClass=runtime-proof`',
  '`operationsLedgerDataRecoveryRehearsed=true`',
  '`operationsLedgerRecoveryPayloadStoredAsDigestOnly=true`',
  '`operationsLedgerRecoveryRestoredDigestVerified=true`',
  '`operationsLedgerPostRecoveryInventoryTotalRows=0`',
  '`operationsLedgerPostRecoveryInventoryStatus=pass-zero-row-cleanup`',
  '`operationsLedgerRollbackRehearsalCarriedForward=true`',
  '`operationsLedgerOutboxRuntimeReplayProofCarriedForward=true`',
  '`productionReady=false`',
  'No raw tenant payload was read or committed.',
];
const FORBIDDEN_FRAGMENTS = [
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
  'console.log',
];

const errors = [];

function readRequired(path) {
  if (!existsSync(path)) {
    errors.push(`Missing required Phase 11H-U file: ${path}`);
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
  if (
    JSON.stringify(artifact.operationsLedgerPostRecoveryCollections) !==
    JSON.stringify(REQUIRED_COLLECTIONS)
  ) {
    errors.push(
      'operationsLedgerPostRecoveryCollections must match the post-recovery cleanup inventory.',
    );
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
  console.error('Phase 11H-U operations-ledger data recovery rehearsal check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11H-U operations-ledger data recovery rehearsal check passed.');
