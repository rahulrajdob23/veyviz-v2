#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-8c-recordings-runtime-fix-result.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-8c-recordings-runtime-fix-result.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '8C',
  objective: 'fix-recordings-service-runtime-readiness-blocker',
  liveMutationPerformed: true,
  liveMutationType: 'env-preserving-deployment-patch',
  namespace: 'veyviz-qa',
  deploymentMutated: 'recordings-service',
  rootCauseCategory: 'DB config',
  sourceChanged: false,
  imageBuiltAndPushed: false,
  imagePinnedByDigest: true,
  envPreserved: true,
  rolloutReady: true,
  readyReplicas: 1,
  serviceType: 'ClusterIP',
  ingressAbsent: true,
  productionConfigChanged: false,
  deploymentManifestChanged: false,
  tenantSemanticsChanged: false,
  externalContractsChanged: false,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  secretValuesAvoided: true,
  otherDeploymentsMutated: false,
  dbMutationPerformed: false,
  secretsCreatedOrChanged: false,
  iamChanged: false,
  publicIngressCreated: false,
};

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 8C Recordings Runtime Fix Result',
  'Objective',
  'Root Cause',
  'Live Mutation',
  'Validation',
  'What Was Not Changed',
  'Residual Risks',
  'Rollback',
  'recordings-service',
  'veyviz-qa',
  'ClusterIP',
];

const REQUIRED_VALIDATION_PASSES = [
  'focusedCheckerTest',
  'focusedChecker',
  'recordingsBuild',
  'architectureGuardrails',
  'contractsCheck',
  'contractsTest',
  'contractsGuardrails',
  'secretHygieneCheck',
  'dockerBuildContextCheck',
  'gitDiffCheck',
  'gitDiffCachedCheck',
];

const STALE_BLOCKER_FRAGMENTS = [
  'architecture:guardrails is blocked',
  'contracts:check is blocked',
  'contracts:guardrails is blocked',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'eyJ',
  '.eyJ',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
  'redis://',
  'rediss://',
];

const PROTECTED_PATHS = [
  'apps',
  'libs',
  'deploy',
  '.env.vm.example',
  'docker-compose.vm.yml',
  'pnpm-lock.yaml',
];

const PROTECTED_MARKERS = [
  'phase-8c-recordings-runtime-fix',
  'fix-recordings-service-runtime-readiness-blocker',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 8C file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function readJson(filePath) {
  const source = readRequiredFile(filePath);
  if (!source) return undefined;
  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${filePath} is invalid JSON: ${error.message}`);
    return undefined;
  }
}

function requireExactValues(result) {
  if (!result) return;
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    if (result[key] !== expected) {
      errors.push(`${key} must be ${JSON.stringify(expected)}.`);
    }
  }
}

function requireRootCause(result) {
  const rootCause = result?.rootCause;
  if (typeof rootCause !== 'string' || rootCause.trim().length < 40) {
    errors.push('rootCause must document the DB config failure.');
    return;
  }
  for (const fragment of ['emptyDir', 'least-privilege', 'Authentication failed']) {
    if (!rootCause.includes(fragment)) {
      errors.push(`rootCause must include: ${fragment}`);
    }
  }
}

function requireHealth(result) {
  const health = result?.recordingsTcpHealth;
  if (!health) {
    errors.push('recordingsTcpHealth is required.');
    return;
  }
  if (health.liveStatus !== 'pass') errors.push('health.live must be pass.');
  if (health.readyStatus !== 'pass') errors.push('health.ready must be pass.');
  if (health.deepStatus !== 'pass' && health.deepStatus !== 'warn') {
    errors.push('health.deep must be pass or warn.');
  }
}

function requireNonEmptyArray(result, key) {
  if (!Array.isArray(result?.[key]) || result[key].length === 0) {
    errors.push(`${key} must be a non-empty array.`);
  }
}

function requireArray(result, key) {
  if (!Array.isArray(result?.[key])) {
    errors.push(`${key} must be an array.`);
  }
}

function requireValidationPasses(result) {
  const validation = result?.validation;
  if (!validation || typeof validation !== 'object' || Array.isArray(validation)) {
    errors.push('validation must be an object.');
    return;
  }
  for (const key of REQUIRED_VALIDATION_PASSES) {
    if (validation[key] !== 'pass') {
      errors.push(`validation.${key} must be pass.`);
    }
  }
}

function rejectStaleBlockers(result) {
  const blockers = result?.blockers;
  if (!Array.isArray(blockers)) return;
  const blockerText = blockers.join('\n');
  for (const fragment of STALE_BLOCKER_FRAGMENTS) {
    if (blockerText.includes(fragment)) {
      errors.push(`blockers must not include stale blocker: ${fragment}`);
    }
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) {
      errors.push(`${filePath} must include: ${fragment}`);
    }
  }
}

function scanForbiddenFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

function listFiles(path) {
  if (!existsSync(path)) return [];
  const stat = statSync(path);
  if (stat.isFile()) return [path];
  if (!stat.isDirectory()) return [];
  const files = [];
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === '.next' ||
      entry.name === 'coverage'
    ) {
      continue;
    }
    const child = join(path, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFiles(child));
    } else if (entry.isFile()) {
      files.push(child);
    }
  }
  return files;
}

function scanProtectedPaths() {
  for (const protectedPath of PROTECTED_PATHS) {
    for (const filePath of listFiles(join(PROTECTED_ROOT, protectedPath))) {
      const source = readFileSync(filePath, 'utf8');
      scanForbiddenFragments(filePath, source, PROTECTED_MARKERS);
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireRootCause(result);
requireHealth(result);
requireValidationPasses(result);
requireNonEmptyArray(result, 'liveMutationSummary');
requireArray(result, 'blockers');
requireNonEmptyArray(result, 'residualRisks');
rejectStaleBlockers(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedPaths();

if (errors.length) {
  console.error('Phase 8C recordings runtime fix check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 8C recordings runtime fix check passed.');
