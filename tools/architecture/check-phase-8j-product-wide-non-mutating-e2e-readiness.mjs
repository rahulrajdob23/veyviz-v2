#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-8j-product-wide-non-mutating-e2e-readiness.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-8j-product-wide-non-mutating-e2e-readiness.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_FEATURES = [
  'dashboard',
  'alerts',
  'recordings',
  'analytics',
  'lpr',
  'drawing-calibration',
  'access-control',
  'site-topology',
  'settings',
  'watchlist',
  'forensics',
  'reports',
  'live-video',
  'external-ai-service-client-ingest',
];

const REQUIRED_VALUES = {
  phase: '8J',
  objective: 'product-wide-non-mutating-e2e-readiness-suite',
  liveMutationPerformed: false,
  mutationPerformed: false,
  productionReady: false,
  e2eExecutionStatus: 'blocked',
  e2eBlocker: 'QA web/auth route unavailable for non-mutating E2E',
  qaWebReachabilityVerified: false,
  qaAuthMaterialAvailable: false,
  playwrightSpecCreated: true,
  playwrightCommand:
    'pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness --project=chromium',
  playwrightCommandExecuted: false,
  playwrightCommandBlocker: 'QA web/auth route unavailable for non-mutating E2E',
  kubernetesMutationPerformed: false,
  dockerBuildOrPushPerformed: false,
  serviceSourceChanged: false,
  deploymentManifestChanged: false,
  productionConfigChanged: false,
  dbMutationPerformed: false,
  secretOrIamMutationPerformed: false,
  publicIngressCreated: false,
  fixtureSeedingPerformed: false,
  writeHttpMethodsUsed: false,
};

const REQUIRED_VALIDATION_COMMANDS = [
  'node --test tools/architecture/check-phase-8j-product-wide-non-mutating-e2e-readiness.test.mjs',
  'node tools/architecture/check-phase-8j-product-wide-non-mutating-e2e-readiness.mjs',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'pnpm run contracts:guardrails',
  'node tools/security/secret-hygiene-check.mjs',
  'node tools/security/docker-build-context-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 8J',
  'Objective',
  'Executive Verdict',
  'Feature Coverage',
  'E2E Suite',
  'Auth Blocker',
  'What Was Not Changed',
  'Required Remediation',
  'Validation Commands',
  'Rollback Note',
  'Audit Criteria',
  'No writes. No seeding.',
  'QA web/auth route unavailable for non-mutating E2E',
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
  'Bearer ',
];

const PROTECTED_PATHS = [
  'services',
  'libs',
  'deploy',
  '.env.vm.example',
  'docker-compose.vm.yml',
  'pnpm-lock.yaml',
  'apps/web/app',
  'apps/web/components',
  'apps/web/lib',
  'apps/web/pages',
];

const PROTECTED_MARKERS = [
  'phase-8j-live-mutation-approved',
  'phase-8j-kubernetes-mutated',
  'phase-8j-service-source-changed',
  'phase-8j-deploy-manifest-changed',
  'phase-8j-db-mutated',
  'phase-8j-secret-iam-mutated',
  'phase-8j-public-ingress-created',
  'phase-8j-fixture-seeded',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 8J file: ${filePath}`);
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
    if (result[key] !== expected) errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
}

function requireFeatureResults(result) {
  const results = result?.featureResults;
  if (!Array.isArray(results)) {
    errors.push('featureResults must be an array.');
    return;
  }
  const features = results.map((entry) => entry?.feature);
  if (JSON.stringify(features) !== JSON.stringify(REQUIRED_FEATURES)) {
    errors.push(
      `featureResults must include required features in order: ${REQUIRED_FEATURES.join(', ')}`,
    );
  }
  for (const entry of results) {
    const prefix = `featureResults.${entry?.feature ?? 'unknown'}`;
    if (!['pass', 'partial', 'blocked', 'not-run'].includes(entry?.testStatus)) {
      errors.push(`${prefix}.testStatus is invalid.`);
    }
    if (entry?.testStatus !== 'blocked') {
      errors.push(`${prefix}.testStatus must remain blocked until approved QA web/auth exists.`);
    }
    if (entry?.mutationPerformed !== false)
      errors.push(`${prefix}.mutationPerformed must be false.`);
    if (entry?.testStatus === 'blocked') {
      if (entry.frontendRouteChecked !== false)
        errors.push(`${prefix}.frontendRouteChecked must be false.`);
      if (entry.backendReadApisChecked !== false)
        errors.push(`${prefix}.backendReadApisChecked must be false.`);
      if (entry.tenantAuthChecked !== false)
        errors.push(`${prefix}.tenantAuthChecked must be false.`);
      if (entry.blocker !== 'QA web/auth route unavailable for non-mutating E2E') {
        errors.push(`${prefix}.blocker must record QA web/auth route unavailable.`);
      }
    }
    if (!Array.isArray(entry?.requiredRemediation)) {
      errors.push(`${prefix}.requiredRemediation must be an array.`);
    }
  }
}

function requireExactArray(result, key, expectedValues) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  if (JSON.stringify(actual) !== JSON.stringify(expectedValues)) {
    errors.push(`${key} must be exactly ${expectedValues.join(' | ')}.`);
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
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
    if (entry.isDirectory()) files.push(...listFiles(child));
    else if (entry.isFile()) files.push(child);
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
const specSource = readRequiredFile(
  'apps/web/tests/e2e/product-readiness/product-wide-readiness.spec.ts',
);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireFeatureResults(result);
requireExactArray(result, 'validationCommands', REQUIRED_VALIDATION_COMMANDS);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(
  'apps/web/tests/e2e/product-readiness/product-wide-readiness.spec.ts',
  specSource,
  [
    'method: "POST"',
    "method: 'POST'",
    'method: "PUT"',
    "method: 'PUT'",
    'method: "PATCH"',
    "method: 'PATCH'",
    'method: "DELETE"',
    "method: 'DELETE'",
  ],
);
scanProtectedPaths();

if (errors.length) {
  console.error('Phase 8J product-wide non-mutating E2E readiness check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 8J product-wide non-mutating E2E readiness check passed.');
