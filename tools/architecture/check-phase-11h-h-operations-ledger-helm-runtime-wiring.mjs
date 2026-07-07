#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-11h-h-operations-ledger-helm-runtime-wiring.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-11h-h-operations-ledger-helm-runtime-wiring.md';

const REQUIRED_VALUES = {
  phase: '11H-H',
  objective: 'operations-ledger-helm-kustomize-runtime-owner-workload-wiring',
  sourceMutationPerformed: true,
  liveMutationPerformed: false,
  dbMutationPerformed: false,
  operationsLedgerKustomizeWorkloadDefined: true,
  operationsLedgerHelmDeploymentRendered: true,
  operationsLedgerHelmServiceRendered: true,
  operationsLedgerHelmConfigRendered: true,
  apiGatewayOperationsLedgerEnvRendered: true,
  operationsLedgerImageValueDefined: true,
  operationsLedgerImageRewriteDefined: true,
  operationsLedgerWorkloadIdentitySourceDefined: true,
  operationsLedgerSecretProviderSourceDefined: true,
  operationsLedgerPrivateDbSecretMountDefined: true,
  operationsLedgerAnalyticsCompatibilityEnvRendered: true,
  defaultRuntimeBundleRegenerated: true,
  costCellRuntimeBundleRegenerated: true,
  operationsLedgerTrafficSwitchedLive: false,
  operationsLedgerPrivateDbRuntimeOwnership: false,
  operationsLedgerDataMigrationPerformed: false,
  operationsLedgerOutboxImplemented: false,
  analyticsCompatibilityPreserved: true,
  terraformHelmSourceOfTruthPreserved: true,
  manualKubectlDriftIntroduced: false,
  secretValuesPrinted: false,
  storageStatesCommitted: false,
  productionReady: false,
};

const REQUIRED_BLOCKERS = [
  'operations-ledger image build, push, Helm upgrade, and live rollout are not performed in this phase',
  'operations-ledger private DB runtime ownership and data migration proof are not complete',
  'operations-ledger DB-backed outbox and rollback/data recovery evidence remain pending',
];

const REQUIRED_VALIDATIONS = [
  'node --test tools/deploy/helm-runtime-chart.test.mjs',
  'pnpm run deploy:helm:render',
  'node tools/deploy/render-helm-runtime-bundle.mjs --source deploy/k8s/overlays/env/cost-cell --out deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml --profile cost-cell',
  'node --test tools/architecture/check-phase-11h-h-operations-ledger-helm-runtime-wiring.test.mjs',
  'node tools/architecture/check-phase-11h-h-operations-ledger-helm-runtime-wiring.mjs',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const FILE_FRAGMENTS = [
  ['deploy/k8s/base/platform-core/kustomization.yaml', 'operations-ledger'],
  [
    'deploy/k8s/base/platform-core/api-gateway-core/configmap.yaml',
    'OPERATIONS_LEDGER_SERVICE_HOST: operations-ledger-service',
  ],
  [
    'deploy/k8s/base/platform-core/api-gateway-core/configmap.yaml',
    "OPERATIONS_LEDGER_SERVICE_PORT: '7001'",
  ],
  ['deploy/k8s/base/platform-core/operations-ledger/deployment.yaml', 'operations-ledger-service'],
  ['deploy/k8s/base/platform-core/operations-ledger/deployment.yaml', 'MONGO_URI_FILE'],
  ['deploy/k8s/base/platform-core/operations-ledger/service.yaml', 'name: tcp'],
  ['deploy/k8s/base/platform-core/operations-ledger/configmap.yaml', 'OPERATIONS_LEDGER_MONGO_DB'],
  [
    'deploy/k8s/base/platform-core/operations-ledger/configmap.yaml',
    'ANALYTICS_SERVICE_HOST: analytics-service',
  ],
  [
    'deploy/k8s/base/security/workload-identity/service-account-placeholders.yaml',
    'operations-ledger-service@<project-id>.iam.gserviceaccount.com',
  ],
  [
    'deploy/k8s/base/security/secret-delivery/secret-provider-class-placeholders.yaml',
    'operations-ledger-mongo-uri',
  ],
  ['deploy/helm/veyviz-hub/values.yaml', 'operations-ledger-service: {}'],
  [
    'tools/deploy/render-helm-runtime-bundle.mjs',
    "['operations-ledger-service:phase-1-scaffold', 'operations-ledger-service']",
  ],
  ['deploy/helm/veyviz-hub/templates/runtime-bundle.yaml', 'name: operations-ledger-service'],
  [
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
    'name: operations-ledger-service',
  ],
  ['tools/deploy/validate-helm-runtime-chart.mjs', 'validateOperationsLedgerOwnerContracts'],
  ['tools/deploy/helm-runtime-chart.test.mjs', 'requires operations-ledger owner workload'],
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
    errors.push(`Missing required Phase 11H-H file: ${path}`);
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
    if (source.includes(fragment)) {
      errors.push(`${path} contains forbidden fragment: ${fragment}`);
    }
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

for (const [filePath, fragment] of FILE_FRAGMENTS) {
  const source = readRequired(filePath);
  if (source && !source.includes(fragment)) {
    errors.push(`${filePath} must include ${fragment}.`);
  }
}

for (const fragment of [
  'Phase 11H-H Operations-Ledger Helm Runtime Wiring',
  '`operationsLedgerHelmDeploymentRendered=true`',
  '`terraformHelmSourceOfTruthPreserved=true`',
  '`manualKubectlDriftIntroduced=false`',
  '`operationsLedgerTrafficSwitchedLive=false`',
  '`productionReady=false`',
]) {
  if (!reportSource.includes(fragment)) errors.push(`${REPORT_PATH} must include: ${fragment}`);
}

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 11H-H operations-ledger Helm runtime wiring check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11H-H operations-ledger Helm runtime wiring check passed.');
