#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-8k-tenant-negative-auth-regression-packet.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-8k-tenant-negative-auth-regression-packet.md';
const SPEC_PATH =
  args.get('--spec') ??
  'apps/web/tests/e2e/product-readiness/tenant-negative-auth-regression.spec.ts';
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
  phase: '8K',
  objective: 'tenant-negative-and-auth-permission-regression-packet',
  liveMutationPerformed: false,
  productionMutationPerformed: false,
  dbMutationPerformed: false,
  fixtureSeedingPerformed: false,
  writeHttpMethodsUsed: false,
  executionBlocker: 'approved QA web/auth tenant pair unavailable',
  approvedQaWebAuthTenantPairAvailable: false,
  playwrightSpecCreated: true,
  testMode: 'non-mutating-read-only',
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  rawLogsCommitted: false,
  tenantSemanticsChanged: false,
  tenantAuthorizationChanged: false,
  externalContractsChanged: false,
  productionReady: false,
};

const REQUIRED_VALIDATION_COMMANDS = [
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
  'Phase 8K',
  'objective',
  'execution status',
  'required tenant principals',
  'feature coverage table',
  'positive read cases',
  'negative cross-tenant cases',
  'permission-denied cases',
  'blocked execution reason',
  'what was not changed',
  'required remediation to execute',
  'rollback note',
  'audit criteria',
  'No tenant-negative success is claimed until approved tenant A / tenant B auth material exists.',
  'No mutation, fixture seeding, or destructive test is allowed.',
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
  'phase-8k-live-mutated',
  'phase-8k-production-mutated',
  'phase-8k-db-mutated',
  'phase-8k-fixture-seeded',
  'phase-8k-write-test-added',
  'phase-8k-service-source-changed',
  'phase-8k-deploy-manifest-changed',
  'phase-8k-tenant-auth-changed',
  'phase-8k-secret-iam-mutated',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 8K file: ${filePath}`);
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

function requireExecutionStatus(result) {
  if (!result) return;
  if (!['blocked', 'pass', 'partial'].includes(result.executionStatus)) {
    errors.push('executionStatus must be blocked, pass, or partial.');
  }
  if (result.executionStatus === 'blocked' && !result.executionBlocker) {
    errors.push('executionBlocker is required when executionStatus is blocked.');
  }
  if (result.executionStatus === 'blocked') {
    if (result.executionBlocker !== 'approved QA web/auth tenant pair unavailable') {
      errors.push('executionBlocker must record approved QA web/auth tenant pair unavailable.');
    }
  }
}

function requireFeatureCoverage(result) {
  const coverage = result?.featureCoverage;
  if (!Array.isArray(coverage)) {
    errors.push('featureCoverage must be an array.');
    return;
  }
  const features = coverage.map((entry) => entry?.feature);
  if (JSON.stringify(features) !== JSON.stringify(REQUIRED_FEATURES)) {
    errors.push(
      `featureCoverage must include required features in order: ${REQUIRED_FEATURES.join(', ')}`,
    );
  }
  for (const entry of coverage) {
    const prefix = `featureCoverage.${entry?.feature ?? 'unknown'}`;
    if (entry?.tenantAPositiveReadPlanned !== true)
      errors.push(`${prefix}.tenantAPositiveReadPlanned must be true.`);
    if (entry?.tenantBNegativeReadPlanned !== true)
      errors.push(`${prefix}.tenantBNegativeReadPlanned must be true.`);
    if (entry?.permissionDeniedCasePlanned !== true)
      errors.push(`${prefix}.permissionDeniedCasePlanned must be true.`);
    if (entry?.crossTenantLeakCheckPlanned !== true)
      errors.push(`${prefix}.crossTenantLeakCheckPlanned must be true.`);
    if (entry?.mutationPerformed !== false)
      errors.push(`${prefix}.mutationPerformed must be false.`);
    if (!['blocked', 'pass', 'partial'].includes(entry?.executionStatus)) {
      errors.push(`${prefix}.executionStatus must be blocked, pass, or partial.`);
    }
    if (result?.executionStatus === 'blocked') {
      if (entry?.executionStatus !== 'blocked')
        errors.push(`${prefix}.executionStatus must be blocked.`);
      if (entry?.blocker !== 'approved QA web/auth tenant pair unavailable') {
        errors.push(`${prefix}.blocker must record approved QA web/auth tenant pair unavailable.`);
      }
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
requireExecutionStatus(result);
requireFeatureCoverage(result);
requireExactArray(result, 'requiredFeaturesCovered', REQUIRED_FEATURES);
requireExactArray(result, 'requiredTenantPrincipals', [
  'tenant-a-read-only-user',
  'tenant-b-read-only-user',
]);
requireExactArray(result, 'validationCommands', REQUIRED_VALIDATION_COMMANDS);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
requireFragments(SPEC_PATH, specSource, [
  'E2E_PRODUCT_READINESS_RUN',
  'E2E_NON_MUTATING_MODE',
  'E2E_TENANT_A_STORAGE_STATE',
  'E2E_TENANT_B_STORAGE_STATE',
  'approved QA web/auth tenant pair unavailable',
]);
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
  console.error(
    ['Phase 8K tenant-negative auth regression packet check failed:', ...errors].join('\n- '),
  );
  process.exit(1);
}

console.log('Phase 8K tenant-negative auth regression packet check passed.');
