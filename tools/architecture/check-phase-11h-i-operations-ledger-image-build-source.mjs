#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-11h-i-operations-ledger-image-build-source.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-11h-i-operations-ledger-image-build-source.md';

const REQUIRED_VALUES = {
  phase: '11H-I',
  objective: 'operations-ledger-image-build-source-readiness',
  sourceMutationPerformed: true,
  liveMutationPerformed: false,
  dbMutationPerformed: false,
  operationsLedgerDockerfileCreated: true,
  operationsLedgerImageInventoryMapped: true,
  operationsLedgerImageBuildReadinessMapped: true,
  operationsLedgerPackageBuildPassed: true,
  operationsLedgerLocalImageBuildExecuted: true,
  operationsLedgerLocalImageBuildResult: 'pass',
  operationsLedgerImagePushed: false,
  operationsLedgerHelmLiveRolloutPerformed: false,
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
  'operations-ledger image has not been pushed to the approved registry or pinned by immutable digest',
  'operations-ledger Helm live rollout is not performed in this phase',
  'operations-ledger private DB runtime ownership and data migration proof are not complete',
  'operations-ledger DB-backed outbox and rollback/data recovery evidence remain pending',
];

const REQUIRED_VALIDATIONS = [
  'node --test tools/k8s/validate-image-inventory.test.mjs',
  'node tools/k8s/validate-image-inventory.mjs',
  'node --test tools/k8s/validate-image-build-readiness.test.mjs',
  'node tools/k8s/validate-image-build-readiness.mjs',
  'pnpm --filter @veyviz/operations-ledger run build',
  'docker build -f services/operations-ledger/Dockerfile -t veyviz-local/operations-ledger-service:codex-source-check .',
  'node --test tools/architecture/check-phase-11h-i-operations-ledger-image-build-source.test.mjs',
  'node tools/architecture/check-phase-11h-i-operations-ledger-image-build-source.mjs',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const FILE_FRAGMENTS = [
  ['services/operations-ledger/Dockerfile', 'pnpm --filter @veyviz/operations-ledger build'],
  ['services/operations-ledger/Dockerfile', 'USER 10001:10001'],
  [
    'tools/k8s/validate-image-inventory.mjs',
    "['operations-ledger-service', 'services/operations-ledger']",
  ],
  ['tools/k8s/validate-image-inventory.test.mjs', 'operations-ledger-service'],
  ['docs/k8s-image-build-inventory.md', 'services/operations-ledger/Dockerfile'],
  ['docs/gke-image-build-push-plan.md', 'operations-ledger-service` is now the 17th'],
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 11H-I Operations-Ledger Image Build Source',
  '`operationsLedgerDockerfileCreated=true`',
  '`operationsLedgerLocalImageBuildResult=pass`',
  '`operationsLedgerImagePushed=false`',
  '`operationsLedgerHelmLiveRolloutPerformed=false`',
  '`operationsLedgerPrivateDbRuntimeOwnership=false`',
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
    errors.push(`Missing required Phase 11H-I file: ${path}`);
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

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) errors.push(`${REPORT_PATH} must include: ${fragment}`);
}

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 11H-I operations-ledger image build source check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11H-I operations-ledger image build source check passed.');
