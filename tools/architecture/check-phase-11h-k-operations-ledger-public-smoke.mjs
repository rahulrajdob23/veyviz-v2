#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-11h-k-operations-ledger-public-smoke.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-11h-k-operations-ledger-public-smoke.md';
const SPEC_PATH =
  args.get('--spec') ??
  'apps/web/tests/e2e/product-readiness/operations-ledger-public-smoke.spec.ts';

const REQUIRED_VALUES = {
  phase: '11H-K',
  objective: 'operations-ledger-public-authenticated-route-smoke',
  sourceMutationPerformed: true,
  liveMutationPerformed: true,
  dbMutationPerformed: true,
  domain: 'hub.veyviz.com',
  authenticatedOperationsLedgerPublicSmokeExecuted: true,
  operationsLedgerPublicRouteSmokeStatus: 'pass',
  tenantASmokeStatus: 'pass',
  tenantBSmokeStatus: 'pass',
  tenantALegalAcceptanceSatisfied: true,
  tenantBLegalAcceptanceSatisfied: true,
  legalAcceptanceSatisfiedThroughRealApi: true,
  iamReadOnlyRoleReconciled: true,
  iamReadOnlyRoleId: 'qa.operations-ledger.readonly',
  writeMethodsUsedOutsideLegalAcceptance: false,
  apiGatewayOperationsLedgerTargetLive: true,
  apiGatewayOperationsLedgerHost: 'operations-ledger-service',
  apiGatewayOperationsLedgerPort: '7001',
  apiGatewayReturnedTypedResponse: true,
  webHtml404Observed: false,
  oidcMismatchObserved: false,
  legalPreconditionObserved: false,
  operationsLedgerServiceTargetUsed: true,
  operationsLedgerPrivateDbRuntimeOwnership: 'metadata-only',
  operationsLedgerDataMigrationPerformed: false,
  operationsLedgerOutboxImplemented: false,
  analyticsCompatibilityPreserved: true,
  tenantAuthPreserved: true,
  authDisabled: false,
  tenantSemanticShortcutAdded: false,
  secretValuesPrinted: false,
  tokensPrinted: false,
  storageStatesCommitted: false,
  productionReady: false,
};

const REQUIRED_PERMISSIONS = [
  'operations.camera_capability.read',
  'operations.context.read',
  'operations.ledger.read',
  'operations.rules.read',
];

const REQUIRED_ROUTES = [
  '/web-api/operations-ledger/rule-templates',
  '/web-api/operations-ledger/areas',
  '/web-api/operations-ledger/exceptions',
  '/web-api/operations-ledger/evidence-health',
  '/web-api/operations-ledger/area-camera-mappings',
  '/web-api/operations-ledger/rule-instances',
  '/web-api/operations-ledger/contexts',
  '/web-api/operations-ledger/camera-capabilities',
];

const REQUIRED_BLOCKERS = [
  'operations-ledger private DB ownership is metadata-only; no least-privilege DB read/write ownership check is proven',
  'operations-ledger data migration proof is not complete',
  'operations-ledger DB-backed outbox and rollback/data recovery evidence remain pending',
  'QA read-only operations-ledger IAM reconciliation was applied live through the internal IAM bootstrap path and still needs durable Terraform/Helm/bootstrap reconciliation',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 11H-K Operations-Ledger Public Smoke',
  '`qa.operations-ledger.readonly`',
  '`operationsLedgerPublicRouteSmokeStatus=pass`',
  '`legalAcceptanceSatisfiedThroughRealApi=true`',
  '`operationsLedgerPrivateDbRuntimeOwnership=metadata-only`',
  '`operationsLedgerDataMigrationPerformed=false`',
  '`operationsLedgerOutboxImplemented=false`',
  '`productionReady=false`',
];

const REQUIRED_SPEC_FRAGMENTS = [
  'OPERATIONS_LEDGER_READ_ROUTES',
  '/web-api/legal/me',
  '/web-api/legal/accept',
  '/web-api/operations-ledger/rule-templates',
  '/web-api/operations-ledger/camera-capabilities',
  'E2E_TENANT_A_USERNAME',
  'E2E_TENANT_B_USERNAME',
  'operations-ledger-public-smoke-summary.json',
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
    errors.push(`Missing required Phase 11H-K file: ${path}`);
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

function requireEmptyArray(actual, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  if (actual.length !== 0) errors.push(`${label} must be empty.`);
}

function scanForbidden(path, source) {
  for (const fragment of FORBIDDEN_FRAGMENTS) {
    if (source.includes(fragment)) errors.push(`${path} contains forbidden fragment: ${fragment}`);
  }
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const specSource = readRequired(SPEC_PATH);
const artifact = readJson(ARTIFACT_PATH);

if (artifact) {
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    if (artifact[key] !== expected) errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
  requireArrayIncludes(
    artifact.iamReadOnlyPermissions,
    REQUIRED_PERMISSIONS,
    'iamReadOnlyPermissions',
  );
  requireArrayIncludes(artifact.routesPassed, REQUIRED_ROUTES, 'routesPassed');
  requireEmptyArray(artifact.routesFailed, 'routesFailed');
  requireArrayIncludes(artifact.remainingBlockers, REQUIRED_BLOCKERS, 'remainingBlockers');
}

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) errors.push(`${REPORT_PATH} must include: ${fragment}`);
}

for (const fragment of REQUIRED_SPEC_FRAGMENTS) {
  if (!specSource.includes(fragment)) errors.push(`${SPEC_PATH} must include: ${fragment}`);
}

if (/storageState\s*:/i.test(specSource) || /storage-state/i.test(specSource)) {
  errors.push(`${SPEC_PATH} must not write or reference storage-state files.`);
}
if (/localStorage/i.test(specSource)) {
  errors.push(`${SPEC_PATH} must not persist localStorage artifacts.`);
}

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);
scanForbidden(SPEC_PATH, specSource);

if (errors.length) {
  console.error('Phase 11H-K operations-ledger public smoke check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11H-K operations-ledger public smoke check passed.');
