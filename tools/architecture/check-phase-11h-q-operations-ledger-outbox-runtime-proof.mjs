#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-11h-q-operations-ledger-outbox-runtime-proof.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-11h-q-operations-ledger-outbox-runtime-proof.md';

const REQUIRED_VALUES = {
  statusClass: 'runtime-proof',
  liveProofPassed: true,
  terraformBacked: true,
  helmBacked: true,
  manualDriftRemaining: true,
  durableBackportRequired: true,
  liveMutationType: 'durable-desired-state-change-required',
  phase: '11H-Q',
  objective: 'operations-ledger-outbox-runtime-proof',
  sourceMutationPerformed: true,
  liveMutationPerformed: true,
  dbMutationPerformed: true,
  operationsLedgerOutboxImplemented: true,
  operationsLedgerOutboxRuntimeReplayProofPassed: true,
  operationsLedgerOutboxCollection: 'operation_outbox',
  operationsLedgerOutboxSchemaVersion: 1,
  operationsLedgerOutboxSyntheticEventInserted: true,
  operationsLedgerOutboxSyntheticEventClaimed: true,
  operationsLedgerOutboxSyntheticEventPublished: true,
  operationsLedgerOutboxIdempotentDuplicatePrevented: true,
  operationsLedgerOutboxSyntheticCleanupPerformed: true,
  operationsLedgerOutboxPayloadStoredAsDigestOnly: true,
  operationsLedgerOutboxPayloadDigest:
    '2696a1782813efd2308d385d1ac4718344dcd8b712400fe3fc2fc31a331da1b4',
  operationsLedgerOutboxAttempts: 1,
  operationsLedgerImageBuiltAndPushed: true,
  operationsLedgerDeploymentPatched: true,
  operationsLedgerRolloutReady: true,
  operationsLedgerImageDigest:
    'asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/operations-ledger-service@sha256:ac01710ffbabd79bc8e2db7ef60acd6a8016820252275b3fe38b9ebac97f8365',
  operationsLedgerHelmSourceBackported: true,
  operationsLedgerHelmSourceDigest:
    'sha256:ac01710ffbabd79bc8e2db7ef60acd6a8016820252275b3fe38b9ebac97f8365',
  operationsLedgerHelmSourceFile: 'deploy/helm/veyviz-hub/values-qa-preonboarding.yaml',
  operationsLedgerHelmAppliedProofPassed: false,
  operationsLedgerHealthLive: 'pass',
  operationsLedgerHealthReady: 'pass',
  operationsLedgerHealthDeep: 'pass',
  operationsLedgerDataMigrationPerformed: false,
  operationsLedgerRollbackRehearsed: false,
  operationsLedgerDataRecoveryRehearsed: false,
  operationsLedgerTrafficSwitchChanged: false,
  analyticsCompatibilityPreserved: true,
  tenantAuthPreserved: true,
  helmAppliedStateReconciled: false,
  terraformAppliedStateReconciled: false,
  secretValuesPrinted: false,
  tokensPrinted: false,
  storageStatesCommitted: false,
  rawTenantPayloadsCommitted: false,
  dbConnectionStringPrinted: false,
  productionReady: false,
  rollbackCommand: 'kubectl rollout undo deployment/operations-ledger-service -n veyviz-qa',
};

const REQUIRED_STATES = ['pending', 'publishing', 'published', 'failed'];
const REQUIRED_BLOCKERS = [
  'operations-ledger rollback and data recovery rehearsals are carried forward by later 11H-T/11H-U and 12R evidence, but 11H-Q remains scoped to outbox runtime proof',
  'operations-ledger Helm source now contains the live-proven image digest, but Helm render/apply proof is still blocked',
  'operations-ledger Terraform applied-state reconciliation remains pending',
  'operations-ledger traffic switch/data migration closure remains outside this outbox runtime proof',
];
const REQUIRED_VALIDATIONS = [
  'node --test tools/architecture/check-phase-11h-q-operations-ledger-outbox-runtime-proof.test.mjs',
  'node tools/architecture/check-phase-11h-q-operations-ledger-outbox-runtime-proof.mjs',
  'node --test tools/architecture/check-phase-11h-p-operations-ledger-outbox-source-adoption.test.mjs',
  'node tools/architecture/check-phase-11h-p-operations-ledger-outbox-source-adoption.mjs',
  'pnpm --filter @veyviz/operations-ledger run test',
  'pnpm --filter @veyviz/operations-ledger run build',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];
const SOURCE_FRAGMENTS = [
  [
    'services/operations-ledger/src/outbox/operations-ledger-outbox.store.ts',
    "OPERATIONS_LEDGER_OUTBOX_COLLECTION = 'operation_outbox'",
    'OPERATIONS_LEDGER_OUTBOX_SCHEMA_VERSION = 1',
    'payloadDigest',
    'insertOne(event)',
    'findOneAndUpdate',
    'markPublished',
    'markFailed',
  ],
  [
    'services/operations-ledger/src/operations-ledger.module.ts',
    'OperationsLedgerOutboxStore',
    'providers: [OperationsLedgerService, OperationsLedgerOutboxStore]',
  ],
];
const REPORT_FRAGMENTS = [
  'Phase 11H-Q Operations-Ledger Outbox Runtime Proof',
  '`statusClass=runtime-proof`',
  '`operationsLedgerOutboxRuntimeReplayProofPassed=true`',
  '`operationsLedgerOutboxSyntheticEventPublished=true`',
  '`operationsLedgerOutboxIdempotentDuplicatePrevented=true`',
  '`operationsLedgerOutboxPayloadStoredAsDigestOnly=true`',
  '`operationsLedgerHelmSourceBackported=true`',
  '`operationsLedgerHelmAppliedProofPassed=false`',
  '`durableBackportRequired=true`',
  '`helmAppliedStateReconciled=false`',
  '`terraformAppliedStateReconciled=false`',
  '`productionReady=false`',
  'This follows the source adoption recorded in Phase 11H-P and does not close the whole operations-ledger extraction by itself.',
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
    errors.push(`Missing required Phase 11H-Q file: ${path}`);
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
  requireArrayIncludes(
    artifact.operationsLedgerOutboxStateMachine,
    REQUIRED_STATES,
    'operationsLedgerOutboxStateMachine',
  );
  requireArrayIncludes(artifact.remainingBlockers, REQUIRED_BLOCKERS, 'remainingBlockers');
  requireArrayIncludes(artifact.validationCommands, REQUIRED_VALIDATIONS, 'validationCommands');
}

for (const [filePath, ...fragments] of SOURCE_FRAGMENTS) {
  const source = readRequired(filePath);
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${filePath} must include ${fragment}.`);
  }
}

for (const fragment of REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) errors.push(`${REPORT_PATH} must include: ${fragment}`);
}

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

const helmSource = readRequired('deploy/helm/veyviz-hub/values-qa-preonboarding.yaml');
if (
  !helmSource.includes('operations-ledger-service') ||
  !helmSource.includes('sha256:ac01710ffbabd79bc8e2db7ef60acd6a8016820252275b3fe38b9ebac97f8365')
) {
  errors.push(
    'deploy/helm/veyviz-hub/values-qa-preonboarding.yaml must pin the live-proven operations-ledger digest.',
  );
}

if (errors.length) {
  console.error('Phase 11H-Q operations-ledger outbox runtime proof check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11H-Q operations-ledger outbox runtime proof check passed.');
