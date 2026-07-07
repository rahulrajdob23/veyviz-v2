#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-11h-p-operations-ledger-outbox-source-adoption.json';
const REPORT_PATH =
  args.get('--report') ??
  'docs/architecture/phase-11h-p-operations-ledger-outbox-source-adoption.md';

const REQUIRED_VALUES = {
  statusClass: 'source-ready',
  liveProofPassed: false,
  terraformBacked: true,
  helmBacked: true,
  manualDriftRemaining: true,
  durableBackportRequired: true,
  liveMutationType: 'none',
  phase: '11H-P',
  objective: 'operations-ledger-outbox-source-adoption',
  sourceMutationPerformed: true,
  liveMutationPerformed: false,
  dbMutationPerformed: false,
  operationsLedgerOutboxImplemented: true,
  operationsLedgerOutboxRuntimeReplayProofPassed: false,
  operationsLedgerOutboxCollection: 'operation_outbox',
  operationsLedgerOutboxSchemaVersion: 1,
  operationsLedgerOutboxPayloadStoredAsDigestOnly: true,
  operationsLedgerOutboxProviderRegistered: true,
  operationsLedgerTrafficSwitchChanged: false,
  operationsLedgerDataMigrationPerformed: false,
  operationsLedgerRollbackRehearsed: false,
  operationsLedgerDataRecoveryRehearsed: false,
  analyticsCompatibilityPreserved: true,
  tenantAuthPreserved: true,
  secretValuesPrinted: false,
  tokensPrinted: false,
  storageStatesCommitted: false,
  rawTenantPayloadsCommitted: false,
  productionReady: false,
};

const REQUIRED_STATES = ['pending', 'publishing', 'published', 'failed'];
const REQUIRED_BLOCKERS = [
  'operations-ledger outbox runtime replay/idempotency proof has not been executed',
  'operations-ledger rollback rehearsal has not been executed',
  'operations-ledger data recovery rehearsal has not been executed',
  'operations-ledger Helm/Terraform applied-state reconciliation remains pending because no Helm release owns the live QA workload',
];
const REQUIRED_VALIDATIONS = [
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
    "export type OperationsLedgerOutboxStatus = 'pending' | 'publishing' | 'published' | 'failed'",
    'payloadDigest',
    'insertOne(event)',
    'findOneAndUpdate',
    'markPublished',
    'markFailed',
    'countByStatus',
    'buildOperationsLedgerOutboxReplayFilter',
  ],
  [
    'services/operations-ledger/src/operations-ledger.module.ts',
    'OperationsLedgerOutboxStore',
    'providers: [OperationsLedgerService, OperationsLedgerOutboxStore]',
  ],
  [
    'services/operations-ledger/src/migration-rollback-proof.ts',
    'outboxImplemented: true',
    'outboxReplayProofPassed: false',
  ],
];
const REPORT_FRAGMENTS = [
  'Phase 11H-P Operations-Ledger Outbox Source Adoption',
  '`statusClass=source-ready`',
  '`operationsLedgerOutboxImplemented=true`',
  '`operationsLedgerOutboxRuntimeReplayProofPassed=false`',
  '`operationsLedgerOutboxPayloadStoredAsDigestOnly=true`',
  '`operationsLedgerTrafficSwitchChanged=false`',
  '`productionReady=false`',
  'This is not runtime-proof',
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
    errors.push(`Missing required Phase 11H-P file: ${path}`);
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

if (errors.length) {
  console.error('Phase 11H-P operations-ledger outbox source adoption check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11H-P operations-ledger outbox source adoption check passed.');
