#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-12j-r2-runtime-config-active-consumer-proof.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-12j-r2-runtime-config-active-consumer-proof.md';
const TEST_PATH =
  args.get('--test-source') ?? 'services/runtime-config-controller/test/k8s-apply.test.mjs';

const REQUIRED_VALUES = {
  statusClass: 'runtime-proof',
  liveProofPassed: true,
  terraformBacked: true,
  helmBacked: true,
  manualDriftRemaining: false,
  durableBackportRequired: true,
  liveMutationType: 'diagnostic-convergence-step',
  phase: '12J-R2',
  objective: 'runtime-config-active-consumer-proof',
  sourceMutationPerformed: true,
  liveMutationPerformed: true,
  runtimeConfigPrivateDbExecutionCarriedForward: true,
  runtimeConfigActiveTargetSourceProofImplemented: true,
  runtimeConfigRequestMode: 'enforce',
  runtimeConfigGeneratedConfigMapsChanged: true,
  runtimeConfigTargetWorkloadMutationSourceProof: true,
  runtimeConfigTargetWorkloadMutationPerformed: true,
  syntheticConsumerProofImplemented: true,
  disposableNamespaceLiveProofPassed: true,
  runtimeConfigWorkloadApplyStatus: 'disposable-runtime-proof-all-targets-applied',
  runtimeConfigStatusReason: 'AllTargetsApplied',
  activeProductionConsumersMutated: false,
  deviceMtlsBehaviorChanged: false,
  serviceClientContractChanged: false,
  runtimeConfigBehaviorChanged: false,
  secretValuesPrinted: false,
  storageStatesCommitted: false,
  tenantPayloadsCommitted: false,
  productionReady: false,
};

const REQUIRED_ARRAYS = {
  runtimeConfigActiveTargetsRequested: ['acl', 'processor', 'transcoder'],
  syntheticConsumerTargets: ['vernemq', 'cloud-processor', 'live-transcoder'],
  syntheticConsumerWorkloadPatchKinds: ['StatefulSet', 'Deployment', 'Deployment'],
  validationCommands: [
    'pnpm --filter @veyviz/runtime-config-controller run test',
    'pnpm --filter @veyviz/runtime-config-controller run build',
    'node --test tools/architecture/check-phase-12j-r2-runtime-config-active-consumer-proof.test.mjs',
    'node tools/architecture/check-phase-12j-r2-runtime-config-active-consumer-proof.mjs',
    'git diff --check',
    'git diff --cached --check',
  ],
};

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 12J-R2',
  'runtime-config-active-consumer-proof',
  'vernemq',
  'cloud-processor',
  'live-transcoder',
  'AllTargetsApplied',
  'disposable namespace lane passed',
  'final gate remains blocked',
  'productionReady=false',
];

const REQUIRED_TEST_FRAGMENTS = [
  'active consumer proof covers every runtime target',
  'phase-12j-r2-active-consumer-proof',
  'StatefulSet/vernemq',
  'Deployment/cloud-processor',
  'Deployment/live-transcoder',
  'AllTargetsApplied',
];

const SECRET_LOOKING_FRAGMENTS = [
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

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 12J-R2 file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function readJson(filePath) {
  const source = readRequired(filePath);
  if (!source) return undefined;
  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${filePath} is invalid JSON: ${error.message}`);
    return undefined;
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
  }
}

function requireArray(actual, expected, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    errors.push(`${label} must be exactly ${JSON.stringify(expected)}.`);
  }
}

function scanForbiddenFragments(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const testSource = readRequired(TEST_PATH);
const artifact = readJson(ARTIFACT_PATH);

if (artifact) {
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    if (artifact[key] !== expected) errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
  for (const [key, expected] of Object.entries(REQUIRED_ARRAYS)) {
    requireArray(artifact[key], expected, key);
  }
  if (!artifact.blocker || !artifact.blocker.includes('production-candidate Helm')) {
    errors.push('blocker must identify the remaining production-candidate Helm/apply proof.');
  }
  if (
    artifact.liveProofCommand !==
    'powershell -File tools/k8s/run-runtime-config-controller-live-validation.ps1 -Namespace veyviz-runtime-config-r2-proof -Apply -Cleanup'
  ) {
    errors.push('liveProofCommand must name the disposable namespace live validation lane.');
  }
  if (
    !artifact.remainingDurableProofRequired ||
    !artifact.remainingDurableProofRequired.includes('Helm')
  ) {
    errors.push('remainingDurableProofRequired must keep the Helm/apply proof blocker explicit.');
  }
}

requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
requireFragments(TEST_PATH, testSource, REQUIRED_TEST_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource);
scanForbiddenFragments(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 12J-R2 runtime-config active consumer proof failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12J-R2 runtime-config active consumer proof passed.');
