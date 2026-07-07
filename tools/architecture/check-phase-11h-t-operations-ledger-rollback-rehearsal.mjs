#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-11h-t-operations-ledger-rollback-rehearsal.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-11h-t-operations-ledger-rollback-rehearsal.md';

const REQUIRED_VALUES = {
  statusClass: 'runtime-proof',
  liveProofPassed: true,
  terraformBacked: true,
  helmBacked: true,
  manualDriftRemaining: true,
  durableBackportRequired: true,
  liveMutationType: 'diagnostic-convergence-step',
  phase: '11H-T',
  objective: 'operations-ledger-deployment-rollback-rehearsal',
  liveMutationPerformed: true,
  dbMutationPerformed: false,
  operationsLedgerRollbackRehearsed: true,
  operationsLedgerRollbackCommandExecuted:
    'kubectl -n veyviz-qa rollout undo deployment/operations-ledger-service --to-revision=6',
  operationsLedgerRollbackRevision: 6,
  operationsLedgerRollbackTargetImage:
    'asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/operations-ledger-service@sha256:f644bea1b55adda3834ec382edf0618e2265a792732ee5b750cb43f3f1ce5601',
  operationsLedgerRollbackRolloutReady: true,
  operationsLedgerForwardRestoreCommandExecuted:
    'kubectl -n veyviz-qa set image deployment/operations-ledger-service operations-ledger-service=asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/operations-ledger-service@sha256:ac01710ffbabd79bc8e2db7ef60acd6a8016820252275b3fe38b9ebac97f8365',
  operationsLedgerForwardRestoreRevision: 7,
  operationsLedgerForwardRestoreImage:
    'asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/operations-ledger-service@sha256:ac01710ffbabd79bc8e2db7ef60acd6a8016820252275b3fe38b9ebac97f8365',
  operationsLedgerForwardRestoreRolloutReady: true,
  operationsLedgerFinalImageDigest:
    'asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/operations-ledger-service@sha256:ac01710ffbabd79bc8e2db7ef60acd6a8016820252275b3fe38b9ebac97f8365',
  operationsLedgerFinalReadyReplicas: '1/1',
  operationsLedgerHealthLive: 'pass',
  operationsLedgerHealthReady: 'pass',
  operationsLedgerHealthDeep: 'pass',
  operationsLedgerDataRecoveryRehearsed: false,
  operationsLedgerDataMigrationPerformed: false,
  operationsLedgerTrafficSwitchChanged: false,
  operationsLedgerOutboxRuntimeReplayProofCarriedForward: true,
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
};

const REQUIRED_BLOCKERS = [
  'operations-ledger data recovery rehearsal has not been executed',
  'operations-ledger Helm/Terraform applied-state reconciliation remains pending because the live image digest was restored directly',
  'operations-ledger traffic switch/data migration closure remains outside this rollback rehearsal proof',
];
const REQUIRED_VALIDATIONS = [
  'node --test tools/architecture/check-phase-11h-t-operations-ledger-rollback-rehearsal.test.mjs',
  'node tools/architecture/check-phase-11h-t-operations-ledger-rollback-rehearsal.mjs',
  'node tools/architecture/check-phase-11h-q-operations-ledger-outbox-runtime-proof.mjs',
  'pnpm --filter @veyviz/operations-ledger run test',
  'pnpm --filter @veyviz/operations-ledger run build',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];
const REPORT_FRAGMENTS = [
  'Phase 11H-T Operations-Ledger Rollback Rehearsal',
  '`statusClass=runtime-proof`',
  '`operationsLedgerRollbackRehearsed=true`',
  '`operationsLedgerDataRecoveryRehearsed=false`',
  '`operationsLedgerHealthLive=pass`',
  '`operationsLedgerHealthReady=pass`',
  '`operationsLedgerHealthDeep=pass`',
  '`manualDriftRemaining=true`',
  '`durableBackportRequired=true`',
  '`productionReady=false`',
  'The environment was restored to the Phase 11H-Q outbox runtime proof digest after the rollback rehearsal.',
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
    errors.push(`Missing required Phase 11H-T file: ${path}`);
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

for (const fragment of REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) errors.push(`${REPORT_PATH} must include: ${fragment}`);
}

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 11H-T operations-ledger rollback rehearsal check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11H-T operations-ledger rollback rehearsal check passed.');
