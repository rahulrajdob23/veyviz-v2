#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-11h-l-operations-ledger-terraform-helm-reconciliation.json';
const REPORT_PATH =
  args.get('--report') ??
  'docs/architecture/phase-11h-l-operations-ledger-terraform-helm-reconciliation.md';

const REQUIRED_VALUES = {
  phase: '11H-L',
  objective: 'operations-ledger-terraform-helm-source-reconciliation',
  sourceMutationPerformed: true,
  liveMutationPerformed: false,
  dbMutationPerformed: false,
  terraformOperationsLedgerMongoSecretGenerated: true,
  premiumCellTfvarsSecretDeclared: true,
  sharedTfvarsSecretDeclared: true,
  operationsLedgerWorkloadIdentityDeclared: true,
  operationsLedgerMongoSecretLeastPrivilegeBound: true,
  operationsLedgerApiInternalTokenAccessDeclared: true,
  qaHelmOperationsLedgerDigestPinned: true,
  viewerBootstrapOperationsLedgerReadPermissionsPresent: true,
  durableIamBootstrapReconciled: true,
  terraformHelmSourceOfTruthPreserved: true,
  manualKubectlDriftIntroduced: false,
  operationsLedgerPrivateDbRuntimeOwnership: 'metadata-only',
  operationsLedgerDataMigrationPerformed: false,
  operationsLedgerOutboxImplemented: false,
  secretValuesPrinted: false,
  tokensPrinted: false,
  storageStatesCommitted: false,
  productionReady: false,
};

const REQUIRED_SOURCE_FRAGMENTS = [
  [
    'deploy/terraform/modules/tenant-cell/main.tf',
    '"${local.secret_prefix}-operations-ledger-mongo-uri"',
  ],
  [
    'deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json',
    '"veyviz-prod-premium-cell-operations-ledger-mongo-uri"',
  ],
  [
    'deploy/config/tenants/veyviz-prod.shared.tfvars.json',
    '"veyviz-prod-shared-operations-ledger-mongo-uri"',
  ],
  ['deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json', '"operations-ledger-service"'],
  ['deploy/config/tenants/veyviz-prod.shared.tfvars.json', '"operations-ledger-service"'],
  ['deploy/helm/veyviz-hub/values-qa-preonboarding.yaml', 'operations-ledger-service'],
  [
    'deploy/helm/veyviz-hub/values-qa-preonboarding.yaml',
    'sha256:f644bea1b55adda3834ec382edf0618e2265a792732ee5b750cb43f3f1ce5601',
  ],
  ['deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml', 'operations.ledger.read'],
  ['deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml', 'operations.rules.read'],
  ['deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml', 'operations.context.read'],
  [
    'deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml',
    'operations.camera_capability.read',
  ],
  [
    'tools/deploy/validate-product-deployment-config.test.mjs',
    'operations-ledger private Mongo URI is Terraform-owned and least-privilege bound',
  ],
];

const REQUIRED_BLOCKERS = [
  'operations-ledger private DB runtime ownership remains metadata-only; least-privilege DB read/write ownership proof is still pending',
  'operations-ledger data migration proof is not complete',
  'operations-ledger DB-backed outbox and rollback/data recovery evidence remain pending',
  'QA Helm upgrade/Terraform apply was not performed in this source-reconciliation phase',
];

const REQUIRED_VALIDATIONS = [
  'node --test tools/deploy/validate-product-deployment-config.test.mjs',
  'helm template veyviz-qa deploy/helm/veyviz-hub -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/values-qa-preonboarding.yaml',
  'node --test tools/architecture/check-phase-11h-l-operations-ledger-terraform-helm-reconciliation.test.mjs',
  'node tools/architecture/check-phase-11h-l-operations-ledger-terraform-helm-reconciliation.mjs',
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
    errors.push(`Missing required Phase 11H-L file: ${path}`);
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

for (const [filePath, fragment] of REQUIRED_SOURCE_FRAGMENTS) {
  const source = readRequired(filePath);
  if (source && !source.includes(fragment)) {
    errors.push(`${filePath} must include ${fragment}.`);
  }
}

for (const fragment of [
  'Phase 11H-L Operations-Ledger Terraform/Helm Reconciliation',
  '`terraformOperationsLedgerMongoSecretGenerated=true`',
  '`operationsLedgerMongoSecretLeastPrivilegeBound=true`',
  '`qaHelmOperationsLedgerDigestPinned=true`',
  '`durableIamBootstrapReconciled=true`',
  '`operationsLedgerPrivateDbRuntimeOwnership=metadata-only`',
  '`productionReady=false`',
]) {
  if (!reportSource.includes(fragment)) errors.push(`${REPORT_PATH} must include: ${fragment}`);
}

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 11H-L operations-ledger Terraform/Helm reconciliation check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11H-L operations-ledger Terraform/Helm reconciliation check passed.');
