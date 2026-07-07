#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-8l-load-soak-baseline-execution-packet.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-8l-load-soak-baseline-execution-packet.md';
const SPEC_PATH =
  args.get('--spec') ?? 'apps/web/tests/e2e/product-readiness/load-soak-baseline.spec.ts';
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

const REQUIRED_METRICS = [
  'request_count',
  'success_count',
  'failure_count',
  'p50_latency_ms',
  'p95_latency_ms',
  'max_latency_ms',
  'http_5xx_count',
  'http_4xx_count',
  'timeout_count',
];

const REQUIRED_VALUES = {
  phase: '8L',
  objective: 'load-and-soak-baseline-execution-packet',
  liveMutationPerformed: false,
  productionMutationPerformed: false,
  dbMutationPerformed: false,
  fixtureSeedingPerformed: false,
  writeHttpMethodsUsed: false,
  executionBlocker: 'approved QA web/auth/load target unavailable',
  approvedQaWebOrApiTargetAvailable: false,
  approvedReadOnlyAuthAvailable: false,
  loadBaselineExecuted: false,
  soakBaselineExecuted: false,
  soakLoopUsesFullBoundedDuration: true,
  defaultDurationBreakRemoved: true,
  testMode: 'non-mutating-read-only',
  loadToolingCreated: true,
  loadCommand:
    'pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness/load-soak-baseline.spec.ts --project=chromium',
  maxConcurrencyPlanned: 5,
  maxDurationSecondsPlanned: 300,
  rawResponseBodiesCommitted: false,
  rawLogsCommitted: false,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  tenantPayloadsPersisted: false,
  tenantSemanticsChanged: false,
  tenantAuthorizationChanged: false,
  externalContractsChanged: false,
  productionReady: false,
};

const REQUIRED_VALIDATION_COMMANDS = [
  'node --test tools/architecture/check-phase-8l-load-soak-baseline-execution-packet.test.mjs',
  'node tools/architecture/check-phase-8l-load-soak-baseline-execution-packet.mjs',
  'node --test tools/architecture/check-phase-8k-tenant-negative-auth-regression-packet.test.mjs',
  'node tools/architecture/check-phase-8k-tenant-negative-auth-regression-packet.mjs',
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
  'Phase 8L',
  'objective',
  'execution status',
  'load/soak target requirements',
  'feature coverage table',
  'planned concurrency/duration',
  'planned metrics',
  'acceptance thresholds',
  'blocked execution reason',
  'what was not changed',
  'required remediation to execute',
  'rollback note',
  'audit criteria',
  'No production readiness is claimed from a blocked load/soak packet.',
  'No load success is claimed unless approved QA target and read-only auth exist.',
  'No write, fixture seeding, destructive test, or production traffic is allowed.',
];

const REQUIRED_SPEC_FRAGMENTS = [
  'LOAD_BASELINE_RUN',
  'E2E_PRODUCT_READINESS_RUN',
  'E2E_NON_MUTATING_MODE',
  'LOAD_BASELINE_TARGET_APPROVED',
  'LOAD_BASELINE_AUTH_READY',
  'LOAD_BASELINE_RATE_CEILING_APPROVED',
  'LOAD_BASELINE_STORAGE_STATE',
  'page.goto',
  'request.get',
  'while (Date.now() < deadline)',
  'load-soak-summary',
  'approved QA web/auth/load target unavailable',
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

const FORBIDDEN_SPEC_WRITE_FRAGMENTS = [
  "method: 'POST'",
  'method: "POST"',
  "method: 'PUT'",
  'method: "PUT"',
  "method: 'PATCH'",
  'method: "PATCH"',
  "method: 'DELETE'",
  'method: "DELETE"',
  '.post(',
  '.put(',
  '.patch(',
  '.delete(',
  'if (durationSeconds === 300) break',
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
  'phase-8l-live-mutated',
  'phase-8l-production-mutated',
  'phase-8l-db-mutated',
  'phase-8l-fixture-seeded',
  'phase-8l-write-test-added',
  'phase-8l-service-source-changed',
  'phase-8l-deploy-manifest-changed',
  'phase-8l-kubernetes-mutated',
  'phase-8l-docker-build-pushed',
  'phase-8l-secret-iam-mutated',
  'phase-8l-public-ingress-created',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 8L file: ${filePath}`);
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

function requireExecution(result) {
  if (!result) return;
  if (!['blocked', 'pass', 'partial', 'fail'].includes(result.executionStatus)) {
    errors.push('executionStatus must be blocked, pass, partial, or fail.');
  }
  if (result.executionStatus === 'blocked') {
    if (!result.executionBlocker) errors.push('executionBlocker is required when blocked.');
    if (result.executionBlocker !== 'approved QA web/auth/load target unavailable') {
      errors.push('executionBlocker must record approved QA web/auth/load target unavailable.');
    }
  }
}

function requireFeatureLoadCases(result) {
  const cases = result?.featureLoadCases;
  if (!Array.isArray(cases)) {
    errors.push('featureLoadCases must be an array.');
    return;
  }
  const features = cases.map((entry) => entry?.feature);
  if (JSON.stringify(features) !== JSON.stringify(REQUIRED_FEATURES)) {
    errors.push(
      `featureLoadCases must include required features in order: ${REQUIRED_FEATURES.join(', ')}`,
    );
  }
  for (const entry of cases) {
    const prefix = `featureLoadCases.${entry?.feature ?? 'unknown'}`;
    if (entry?.readOnlyRoutePlanned !== true)
      errors.push(`${prefix}.readOnlyRoutePlanned must be true.`);
    if (entry?.readOnlyApiPlanned !== true)
      errors.push(`${prefix}.readOnlyApiPlanned must be true.`);
    if (entry?.writePathUsed !== false) errors.push(`${prefix}.writePathUsed must be false.`);
    if (!['blocked', 'pass', 'partial', 'fail'].includes(entry?.executionStatus)) {
      errors.push(`${prefix}.executionStatus must be blocked, pass, partial, or fail.`);
    }
    if (result?.executionStatus === 'blocked') {
      if (entry?.executionStatus !== 'blocked')
        errors.push(`${prefix}.executionStatus must be blocked.`);
      if (entry?.blocker !== 'approved QA web/auth/load target unavailable') {
        errors.push(`${prefix}.blocker must record approved QA web/auth/load target unavailable.`);
      }
    }
  }
}

function requireThresholds(result) {
  const thresholds = result?.acceptanceThresholdsPlanned;
  if (!thresholds || typeof thresholds !== 'object') {
    errors.push('acceptanceThresholdsPlanned must be an object.');
    return;
  }
  const expected = {
    http5xxRateMaxPercent: 1,
    timeoutRateMaxPercent: 1,
    p95LatencyMaxMs: 2000,
    durationSeconds: 300,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (thresholds[key] !== value)
      errors.push(`acceptanceThresholdsPlanned.${key} must be ${value}.`);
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

function scanForbiddenFragments(filePath, source, fragments, label = 'forbidden fragment') {
  for (const fragment of fragments) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains ${label}: ${fragment}`);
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
const specSource = readRequiredFile(SPEC_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireExecution(result);
requireExactArray(result, 'targetFeatureCoverage', REQUIRED_FEATURES);
requireFeatureLoadCases(result);
requireExactArray(result, 'metricsPlanned', REQUIRED_METRICS);
requireThresholds(result);
requireExactArray(result, 'validationCommands', REQUIRED_VALIDATION_COMMANDS);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
requireFragments(SPEC_PATH, specSource, REQUIRED_SPEC_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(SPEC_PATH, specSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(
  SPEC_PATH,
  specSource,
  FORBIDDEN_SPEC_WRITE_FRAGMENTS,
  'forbidden write method',
);
scanProtectedPaths();

if (!existsSync(dirname(SPEC_PATH))) {
  errors.push(`Spec directory missing: ${dirname(SPEC_PATH)}`);
}

if (errors.length > 0) {
  console.error(['Phase 8L load and soak baseline packet check failed:', ...errors].join('\n- '));
  process.exit(1);
}

console.log('Phase 8L load and soak baseline packet check passed.');
