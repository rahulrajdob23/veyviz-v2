#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-11h-j-operations-ledger-live-runtime-proof.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-11h-j-operations-ledger-live-runtime-proof.md';

const REQUIRED_VALUES = {
  phase: '11H-J',
  objective: 'operations-ledger-live-runtime-proof',
  sourceMutationPerformed: false,
  liveMutationPerformed: false,
  dbMutationPerformed: false,
  operationsLedgerDeploymentExists: true,
  operationsLedgerDeploymentReady: true,
  operationsLedgerServiceType: 'ClusterIP',
  operationsLedgerImagePushed: true,
  operationsLedgerImmutableDigestCaptured: true,
  apiGatewayOperationsLedgerTargetLive: true,
  apiGatewayOperationsLedgerHost: 'operations-ledger-service',
  apiGatewayOperationsLedgerPort: '7001',
  operationsLedgerPrivateDbSecretRefsPresent: true,
  operationsLedgerPrivateDbConfigStatus: 'pass-metadata-only',
  operationsLedgerPrivateDbRuntimeOwnership: 'metadata-only',
  operationsLedgerHealthLive: 'pass',
  operationsLedgerHealthReady: 'pass',
  operationsLedgerHealthDeep: 'pass',
  operationsLedgerPublicRouteSmokeStatus: 'not-executed',
  operationsLedgerDataMigrationPerformed: false,
  operationsLedgerOutboxImplemented: false,
  analyticsCompatibilityPreserved: true,
  tenantAuthPreserved: true,
  secretValuesPrinted: false,
  tokensPrinted: false,
  storageStatesCommitted: false,
  productionReady: false,
};

const REQUIRED_BLOCKERS = [
  'operations-ledger public authenticated route smoke still needs execution through app.veyviz.com',
  'operations-ledger private DB ownership is metadata-only; no least-privilege DB read/write ownership check is proven',
  'operations-ledger data migration proof is not complete',
  'operations-ledger DB-backed outbox and rollback/data recovery evidence remain pending',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 11H-J Operations-Ledger Live Runtime Proof',
  '`operationsLedgerDeploymentReady=true`',
  '`operationsLedgerImagePushed=true`',
  '`operationsLedgerPrivateDbRuntimeOwnership=metadata-only`',
  '`operationsLedgerPublicRouteSmokeStatus=not-executed`',
  '`operationsLedgerDataMigrationPerformed=false`',
  '`operationsLedgerOutboxImplemented=false`',
  '`productionReady=false`',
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
    errors.push(`Missing required Phase 11H-J file: ${path}`);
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
  if (!String(artifact.operationsLedgerImageDigest ?? '').includes('@sha256:f9bf9eb3417c2d069')) {
    errors.push('operationsLedgerImageDigest must include the captured immutable digest.');
  }
  requireArrayIncludes(artifact.remainingBlockers, REQUIRED_BLOCKERS, 'remainingBlockers');
}

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) errors.push(`${REPORT_PATH} must include: ${fragment}`);
}

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 11H-J operations-ledger live runtime proof check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11H-J operations-ledger live runtime proof check passed.');
