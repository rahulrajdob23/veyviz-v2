#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-11h-n-operations-ledger-migration-rollback-proof-harness.json';
const REPORT_PATH =
  args.get('--report') ??
  'docs/architecture/phase-11h-n-operations-ledger-migration-rollback-proof-harness.md';

const REQUIRED_VALUES = {
  statusClass: 'source-ready',
  liveProofPassed: false,
  terraformBacked: true,
  helmBacked: true,
  manualDriftRemaining: false,
  durableBackportRequired: false,
  liveMutationType: 'none',
  phase: '11H-N',
  objective: 'operations-ledger-migration-rollback-proof-harness',
  sourceMutationPerformed: true,
  liveMutationPerformed: false,
  dbMutationPerformed: false,
  proofHarnessImplemented: true,
  proofHarnessMode: 'non-destructive-source-evidence',
  migrationExecutionPerformed: false,
  rollbackExecutionPerformed: false,
  dataRecoveryExecutionPerformed: false,
  operationsLedgerDataMigrationPerformed: false,
  operationsLedgerOutboxImplemented: false,
  operationsLedgerRollbackRehearsed: false,
  operationsLedgerTrafficSwitchChanged: false,
  destructiveCommandsAllowed: false,
  requiresExplicitOperatorApproval: true,
  migrationOwner: 'Stream B platform data owner',
  rollbackOwner: 'Stream B platform data owner',
  recoveryOwner: 'Stream B platform data owner',
  secretValuesPrinted: false,
  tokensPrinted: false,
  storageStatesCommitted: false,
  rawTenantPayloadsCommitted: false,
  productionReady: false,
};

const REQUIRED_EVIDENCE = [
  'pre-migration source and target inventory with counts and hashes',
  'dry-run transformation diff with tenant-scoped samples redacted',
  'approved non-production migration execution log',
  'post-migration read parity proof through operations-ledger owner service',
  'rollback rehearsal log proving previous digest or data restore path',
  'outbox implementation and replay/idempotency proof',
];

const REQUIRED_BLOCKERS = [
  'operations-ledger data migration proof is not complete',
  'operations-ledger DB-backed outbox and replay/idempotency proof remain pending',
  'operations-ledger rollback/data recovery rehearsal has not been executed',
  'operations-ledger traffic migration remains blocked until migration, outbox, and rollback evidence pass',
];

const REQUIRED_VALIDATIONS = [
  'node --test tools/architecture/check-phase-11h-n-operations-ledger-migration-rollback-proof-harness.test.mjs',
  'node tools/architecture/check-phase-11h-n-operations-ledger-migration-rollback-proof-harness.mjs',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_SOURCE_FRAGMENTS = [
  [
    'services/operations-ledger/src/operations-ledger.service.ts',
    'rejectWriteUntilTrafficSwitch',
    'OPERATIONS_LEDGER_TRAFFIC_NOT_SWITCHED',
  ],
  [
    'services/operations-ledger/src/contracts/operations-ledger-command-contracts.ts',
    'OPERATIONS_LEDGER_PRIVATE_DB_TARGET',
    'veyviz_operations_ledger',
    'analyticsCompatibilityPreserved: true',
    'productionReady: false',
  ],
  [
    'services/operations-ledger/src/migration-rollback-proof.ts',
    'pre-onboarding-non-destructive',
    "privateDbTarget: 'veyviz_operations_ledger'",
    'dataMigrationPerformed: false',
    'outboxImplemented: false',
    'rollbackRehearsalPerformed: false',
    'dataRecoveryRehearsalPerformed: false',
    'destructiveCommandsAllowed: false',
    'requiresExplicitOperatorApproval: true',
    'productionReady: false',
    'post-migration read parity proof through operations-ledger owner service',
  ],
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 11H-N Operations-Ledger Migration Rollback Proof Harness',
  '`proofHarnessImplemented=true`',
  '`migrationExecutionPerformed=false`',
  '`rollbackExecutionPerformed=false`',
  '`operationsLedgerOutboxImplemented=false`',
  '`destructiveCommandsAllowed=false`',
  '`requiresExplicitOperatorApproval=true`',
  '`productionReady=false`',
  'data migration, DB-backed outbox, replay/idempotency, rollback rehearsal, and data recovery proof remain pending',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
  'BEGIN OPENSSH PRIVATE KEY',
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
    errors.push(`Missing required Phase 11H-N file: ${path}`);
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

function requireFragments(path, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${path} must include ${fragment}.`);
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
  requireArrayIncludes(
    artifact.evidenceRequiredBeforeUnblock,
    REQUIRED_EVIDENCE,
    'evidenceRequiredBeforeUnblock',
  );
  requireArrayIncludes(artifact.remainingBlockers, REQUIRED_BLOCKERS, 'remainingBlockers');
  requireArrayIncludes(artifact.validationCommands, REQUIRED_VALIDATIONS, 'validationCommands');
  if (artifact.sourceEvidence?.writeGuard !== 'OPERATIONS_LEDGER_TRAFFIC_NOT_SWITCHED') {
    errors.push('sourceEvidence.writeGuard must preserve OPERATIONS_LEDGER_TRAFFIC_NOT_SWITCHED.');
  }
  if (artifact.sourceEvidence?.privateDbTarget !== 'veyviz_operations_ledger') {
    errors.push('sourceEvidence.privateDbTarget must be veyviz_operations_ledger.');
  }
}

for (const [path, ...fragments] of REQUIRED_SOURCE_FRAGMENTS) {
  requireFragments(path, readRequired(path), fragments);
}

requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 11H-N operations-ledger migration rollback proof harness check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11H-N operations-ledger migration rollback proof harness check passed.');
