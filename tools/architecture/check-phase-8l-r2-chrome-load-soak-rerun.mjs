#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-8l-r2-chrome-load-soak-rerun.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-8l-r2-chrome-load-soak-rerun.md';
const SPEC_PATH =
  args.get('--spec') ?? 'apps/web/tests/e2e/product-readiness/load-soak-baseline.spec.ts';

const REQUIRED_FALSE_FIELDS = [
  'writeHttpMethodsUsed',
  'fixtureSeedingPerformed',
  'storageStatesCommitted',
  'secretValuesPrinted',
  'browserCrash',
  'productionReady',
];

const REQUIRED_TRUE_FIELDS = [
  'loadSoakRerunExecuted',
  'browserContextReuseImplemented',
  'chromePluginOrExecutableUsed',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 8L-R2',
  'objective',
  'execution status',
  'harness changes',
  'load/soak result',
  'acceptance thresholds',
  'safety boundary',
  'what was not changed',
  'storage state handling',
  'rollback note',
  'audit criteria',
  'No write HTTP methods were used.',
  'No fixture seeding was performed.',
  'No production readiness claim was made.',
];

const REQUIRED_SPEC_FRAGMENTS = [
  'E2E_CHROME_EXECUTABLE_PATH',
  'E2E_CHROME_EXTENSION_PATH',
  'E2E_LOAD_USE_PERSISTENT_CONTEXT',
  'E2E_HOST_RESOLVER_RULES',
  'launchLoadContext',
  'newPageWithRetry',
  'safeClosePage',
  'browser_crash_count',
  'write_method_count',
  'load-soak-summary',
  'while (Date.now() < deadline)',
  "loadContext.context.on('request'",
];

const FORBIDDEN_SPEC_FRAGMENTS = [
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
  'await browser.newContext({ storageState: storageStatePath })',
  '--host-resolver-rules=MAP hub.veyviz.com 8.233.159.30',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'eyJ',
  '.eyJ',
  'password=',
  'token=',
  'secretPayload',
  'mongodb://',
  'mongodb+srv://',
  'redis://',
  'rediss://',
  'Bearer ',
  'storage-state.json"',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 8L-R2 file: ${filePath}`);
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

function requireArtifact(artifact) {
  if (!artifact) return;

  if (artifact.phase !== '8L-R2') errors.push('phase must be 8L-R2.');
  if (artifact.domain !== 'hub.veyviz.com') errors.push('domain must be hub.veyviz.com.');
  for (const field of REQUIRED_TRUE_FIELDS) {
    if (artifact[field] !== true) errors.push(`${field} must be true.`);
  }
  for (const field of REQUIRED_FALSE_FIELDS) {
    if (artifact[field] !== false) errors.push(`${field} must be false.`);
  }
  if (artifact.durationSeconds < 300) errors.push('durationSeconds must be at least 300.');
  if (artifact.maxConcurrency !== 5) errors.push('maxConcurrency must be 5.');
  if (!['pass', 'partial', 'fail'].includes(artifact.loadSoakResult)) {
    errors.push('loadSoakResult must be pass, partial, or fail.');
  }
  if (!['none', 'browser-harness', 'app-5xx', 'timeout', 'mixed'].includes(artifact.failureClass)) {
    errors.push('failureClass is invalid.');
  }
  if (artifact.requestCount <= 0) errors.push('requestCount must be greater than zero.');
  if (artifact.http5xxRatePercent > 1) errors.push('http5xxRatePercent must be <= 1.');
  if (artifact.timeoutRatePercent > 1) errors.push('timeoutRatePercent must be <= 1.');
  if (artifact.p95LatencyMs > 2000) errors.push('p95LatencyMs must be <= 2000.');
  if (artifact.browserCrashCount !== 0) errors.push('browserCrashCount must be 0.');
  if (artifact.writeMethodCount !== 0) errors.push('writeMethodCount must be 0.');
  if (artifact.transientAuthHelperCookieOutputOccurred !== true) {
    errors.push('transientAuthHelperCookieOutputOccurred must be recorded true.');
  }
  if (artifact.transientAuthHelperOutputCommitted !== false) {
    errors.push('transientAuthHelperOutputCommitted must be false.');
  }
  if (artifact.tenantAAuthSessionsInvalidatedAfterRun !== true) {
    errors.push('tenantAAuthSessionsInvalidatedAfterRun must be true.');
  }

  const computed5xxRate = (artifact.http5xxCount / Math.max(artifact.requestCount, 1)) * 100;
  const computedTimeoutRate = (artifact.timeoutCount / Math.max(artifact.requestCount, 1)) * 100;
  if (Math.abs(computed5xxRate - artifact.http5xxRatePercent) > 0.001) {
    errors.push('http5xxRatePercent must match http5xxCount/requestCount.');
  }
  if (Math.abs(computedTimeoutRate - artifact.timeoutRatePercent) > 0.001) {
    errors.push('timeoutRatePercent must match timeoutCount/requestCount.');
  }
  if (artifact.successCount + artifact.failureCount !== artifact.requestCount) {
    errors.push('successCount plus failureCount must equal requestCount.');
  }

  if (artifact.loadSoakResult === 'pass') {
    if (artifact.failureClass !== 'none')
      errors.push('passing load/soak must use failureClass none.');
    if (artifact.failureCount !== 0) errors.push('passing load/soak must have failureCount 0.');
    if (artifact.http5xxCount !== 0) errors.push('passing load/soak must have http5xxCount 0.');
    if (artifact.timeoutCount !== 0) errors.push('passing load/soak must have timeoutCount 0.');
    if (artifact.successCount !== artifact.requestCount) {
      errors.push('passing load/soak successCount must equal requestCount.');
    }
  }
}

function requireFragments(source, fragments, label) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${label} missing required fragment: ${fragment}`);
  }
}

function rejectFragments(source, fragments, label) {
  for (const fragment of fragments) {
    if (source.includes(fragment)) errors.push(`${label} contains forbidden fragment: ${fragment}`);
  }
}

function rejectSecrets(source, label) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment))
      errors.push(`${label} contains forbidden secret-looking fragment.`);
  }
}

const artifact = readJson(ARTIFACT_PATH);
const report = readRequiredFile(REPORT_PATH);
const spec = readRequiredFile(SPEC_PATH);

requireArtifact(artifact);
requireFragments(report, REQUIRED_REPORT_FRAGMENTS, 'report');
requireFragments(spec, REQUIRED_SPEC_FRAGMENTS, 'spec');
rejectFragments(spec, FORBIDDEN_SPEC_FRAGMENTS, 'spec');
rejectSecrets(report, 'report');
rejectSecrets(JSON.stringify(artifact ?? {}), 'artifact');

if (errors.length > 0) {
  console.error(errors.map((error) => `- ${error}`).join('\n'));
  process.exit(1);
}

console.log('Phase 8L-R2 Chrome load/soak rerun check passed.');
