#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-8jk-z-r-dns-tls-e2e-execution.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-8jk-z-r-dns-tls-e2e-execution.md';

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
  'BEGIN OPENSSH PRIVATE KEY',
  'secretPayload',
  'mongodb://',
  'mongodb+srv://',
  'redis://:',
  'rediss://:',
  'Bearer ',
  'Cookie:',
  'Set-Cookie:',
  'access_token',
  'refresh_token',
  'id_token',
];

const REQUIRED_VALIDATION_COMMANDS = [
  'node --test tools/architecture/check-phase-8jk-z-r-dns-tls-e2e-execution.test.mjs',
  'node tools/architecture/check-phase-8jk-z-r-dns-tls-e2e-execution.mjs',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'pnpm run contracts:guardrails',
  'node tools/security/secret-hygiene-check.mjs',
  'node tools/security/docker-build-context-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const errors = [];

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 8JK-Z-R file: ${filePath}`);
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

function requireEqual(actual, expected, label) {
  if (actual !== expected) errors.push(`${label} must be ${JSON.stringify(expected)}.`);
}

function requireOneOf(actual, values, label) {
  if (!values.includes(actual)) errors.push(`${label} must be one of ${values.join(', ')}.`);
}

function requireArrayIncludes(actual, expected, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  for (const value of expected) {
    if (!actual.includes(value)) errors.push(`${label} must include ${value}.`);
  }
}

function requireExecutionCommand(result, command, status) {
  const entries = result?.readinessExecutionCommands;
  if (!Array.isArray(entries)) {
    errors.push('readinessExecutionCommands must be an array.');
    return;
  }
  const entry = entries.find((candidate) => candidate.command === command);
  if (!entry) {
    errors.push(`readinessExecutionCommands must include ${command}.`);
    return;
  }
  if (entry.status !== status) {
    errors.push(`${command} status must be ${status}.`);
  }
}

function requireFragment(source, fragment, filePath) {
  if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
}

function scanForbidden(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment))
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
  }
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

if (result) {
  requireEqual(result.phase, '8JK-Z-R', 'phase');
  requireEqual(result.domain, 'hub.veyviz.com', 'domain');
  requireEqual(result.expectedStaticIp, '8.233.159.30', 'expectedStaticIp');
  requireEqual(result.dnsActionRequired, 'A hub.veyviz.com -> 8.233.159.30', 'dnsActionRequired');
  requireEqual(result.storageStatesCommitted, false, 'storageStatesCommitted');
  requireEqual(result.secretValuesPrinted, false, 'secretValuesPrinted');
  requireEqual(result.authDisabled, false, 'authDisabled');
  requireEqual(result.tenantSemanticShortcutAdded, false, 'tenantSemanticShortcutAdded');
  requireEqual(result.productionReady, false, 'productionReady');

  if (result.dnsResolvedToExpectedIp === true) {
    requireEqual(result.dnsResolvedAddress, '8.233.159.30', 'dnsResolvedAddress');
    requireEqual(result.ingressAddress, '8.233.159.30', 'ingressAddress');
    requireEqual(result.managedCertificateReady, true, 'managedCertificateReady');
    requireEqual(result.managedCertificateStatus, 'Active', 'managedCertificateStatus');
    requireEqual(result.managedCertificateDomainStatus, 'Active', 'managedCertificateDomainStatus');
    requireEqual(result.publicHttpsWebReady, true, 'publicHttpsWebReady');
    requireEqual(result.publicHttpsKeycloakReady, true, 'publicHttpsKeycloakReady');
    requireEqual(
      result.tenantAReadOnlyStorageStateCreated,
      true,
      'tenantAReadOnlyStorageStateCreated',
    );
    requireEqual(
      result.tenantBReadOnlyStorageStateCreated,
      true,
      'tenantBReadOnlyStorageStateCreated',
    );
    requireEqual(result.phase8JExecuted, true, 'phase8JExecuted');
    requireEqual(result.phase8KExecuted, true, 'phase8KExecuted');
    requireEqual(result.phase8LExecuted, true, 'phase8LExecuted');
    requireOneOf(result.phase8JResult, ['pass', 'partial', 'fail'], 'phase8JResult');
    requireOneOf(result.phase8KResult, ['pass', 'partial', 'fail'], 'phase8KResult');
    requireOneOf(result.phase8LResult, ['pass', 'partial', 'fail'], 'phase8LResult');
    requireExecutionCommand(
      result,
      'pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness/product-wide-readiness.spec.ts --project=chromium',
      result.phase8JResult === 'pass' ? 'passed' : 'failed',
    );
    requireExecutionCommand(
      result,
      'pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness/tenant-negative-auth-regression.spec.ts --project=chromium',
      result.phase8KResult === 'pass' ? 'passed' : 'failed',
    );
    requireExecutionCommand(
      result,
      'pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness/load-soak-baseline.spec.ts --project=chromium',
      result.phase8LResult === 'pass' ? 'passed' : 'failed',
    );
    if (result.phase8LResult === 'fail' && !String(result.phase8LFailure ?? '').trim()) {
      errors.push('phase8LFailure must explain a failed executed load/soak baseline.');
    }
  } else {
    requireEqual(result.managedCertificateReady, false, 'managedCertificateReady');
    requireEqual(result.publicHttpsWebReady, false, 'publicHttpsWebReady');
    requireEqual(result.publicHttpsKeycloakReady, false, 'publicHttpsKeycloakReady');
    requireEqual(
      result.tenantAReadOnlyStorageStateCreated,
      false,
      'tenantAReadOnlyStorageStateCreated',
    );
    requireEqual(
      result.tenantBReadOnlyStorageStateCreated,
      false,
      'tenantBReadOnlyStorageStateCreated',
    );
    requireEqual(result.phase8JExecuted, false, 'phase8JExecuted');
    requireEqual(result.phase8KExecuted, false, 'phase8KExecuted');
    requireEqual(result.phase8LExecuted, false, 'phase8LExecuted');
    requireEqual(result.phase8JResult, 'blocked', 'phase8JResult');
    requireEqual(result.phase8KResult, 'blocked', 'phase8KResult');
    requireEqual(result.phase8LResult, 'blocked', 'phase8LResult');
    if (!String(result.blocker ?? '').includes('hub.veyviz.com still resolves')) {
      errors.push('blocker must name the DNS mismatch.');
    }
  }

  requireArrayIncludes(
    result.validationCommands,
    REQUIRED_VALIDATION_COMMANDS,
    'validationCommands',
  );
}

for (const fragment of [
  'Phase 8JK-Z-R DNS/TLS E2E Execution',
  'DNS_ACTION_REQUIRED:',
  'A hub.veyviz.com -> 8.233.159.30',
  result?.dnsResolvedToExpectedIp === true
    ? '8J and 8K passed; 8L executed and failed.'
    : 'No 8J, 8K, or 8L execution is claimed.',
  'productionReady=false',
  'Rollback',
]) {
  requireFragment(reportSource, fragment, REPORT_PATH);
}

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length > 0) {
  console.error('Phase 8JK-Z-R DNS/TLS E2E execution check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 8JK-Z-R DNS/TLS E2E execution check passed.');
