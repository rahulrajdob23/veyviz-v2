#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-10a-alerts-e2e-remediation-foundation.json';
const REPORT_PATH =
  args.get('--report') ??
  'docs/architecture/phase-10a-alerts-e2e-remediation-foundation.md';
const ALERTS_HEALTH_PATH =
  args.get('--alerts-health') ?? 'services/alerts/src/health/alerts-health.controller.ts';
const ALERTS_HEALTH_SPEC_PATH =
  args.get('--alerts-health-spec') ?? 'services/alerts/src/health/alerts-health.controller.spec.ts';
const TENANT_NEGATIVE_SPEC_PATH =
  args.get('--tenant-negative-spec') ??
  'apps/web/tests/e2e/product-readiness/alerts-tenant-negative.spec.ts';

const REQUIRED_VALUES = {
  phase: '10A',
  feature: 'alerts',
  liveMutationPerformed: false,
  dbMutationPerformed: false,
  publicIngressChanged: false,
  productionReady: false,
  runtimeReadinessStatus: 'blocked',
};

const REQUIRED_GAP_IDS = [
  'redis-fanout',
  'websocket-route-ownership',
  'notification-provider-proof',
  'private-alert-media-signing',
  'watchlist-side-effect-proof',
];

const REQUIRED_HOOKS = [
  'services/alerts deep health reports metadata-only redis, websocket, notification, media, and watchlist readiness checks',
  'apps/web product-readiness alerts tenant-negative stubs stay skipped unless non-mutating QA tenant evidence is explicitly enabled',
];

const REQUIRED_VALIDATION_COMMANDS = [
  'node tools/architecture/check-phase-10a-alerts-e2e-remediation-foundation.mjs',
  'node --test tools/architecture/check-phase-10a-alerts-e2e-remediation-foundation.test.mjs',
  'pnpm --filter @veyviz/alerts run test -- alerts-health.controller.spec.ts --runInBand',
  'pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness/alerts-tenant-negative.spec.ts --project=chromium --list',
  'git diff --check',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 10A',
  'Runtime Status',
  'runtimeReadinessStatus=blocked',
  'productionReady=false',
  'Redis Fanout',
  'Websocket Route Ownership',
  'Notification Provider Proof',
  'Private Alert Media Signing',
  'Watchlist Side-Effect Proof',
  'Tenant-Negative Stubs',
  'No live mutation',
  'No alert ingest',
];

const REQUIRED_HEALTH_FRAGMENTS = [
  'alerts.redis-fanout.deep',
  'alerts.websocket-route.deep',
  'alerts.notification.deep',
  'alerts.media-signing.deep',
  'alerts.watchlist-side-effect.deep',
  'metadata-only',
  'redisCredentialsExposed: false',
  'internalTokensExposed: false',
];

const REQUIRED_HEALTH_SPEC_FRAGMENTS = [
  'reports Phase 10A remediation readiness gaps as metadata-only checks',
  'alerts.redis-fanout.deep',
  'alerts.websocket-route.deep',
  'alerts.media-signing.deep',
  'alerts.watchlist-side-effect.deep',
  'redisCredentialsExposed: false',
  'internalTokensExposed: false',
];

const REQUIRED_TENANT_NEGATIVE_FRAGMENTS = [
  'E2E_ALERTS_TENANT_NEGATIVE_RUN',
  'E2E_NON_MUTATING_MODE',
  'test.skip',
  '/web-api/alerts',
  '/web-api/alerts/stats',
  '/web-api/alerts/taxonomy',
  '/en/alerts/rules',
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

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 10A file: ${filePath}`);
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

function requireArray(result, key) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return [];
  }
  return actual;
}

function requireGapIds(result) {
  const gaps = requireArray(result, 'readinessGaps');
  const actual = gaps.map((gap) => gap?.id);
  if (JSON.stringify(actual) !== JSON.stringify(REQUIRED_GAP_IDS)) {
    errors.push(`readinessGaps must be exactly ${REQUIRED_GAP_IDS.join(' | ')}.`);
  }
}

function requireExactArray(result, key, expectedValues) {
  const actual = requireArray(result, key);
  if (JSON.stringify(actual) !== JSON.stringify(expectedValues)) {
    errors.push(`${key} must be exactly ${expectedValues.join(' | ')}.`);
  }
}

function requireArrayContains(result, key, expectedValues) {
  const actual = requireArray(result, key);
  for (const expected of expectedValues) {
    if (!actual.includes(expected)) errors.push(`${key} must include: ${expected}`);
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
  }
}

// A forbidden fragment stands for credential material in committed source. `Bearer ` on its
// own is the scheme name, not a credential, and services/alerts/src/health/alerts-health.controller.spec.ts
// spells it inside NEGATIVE assertions - /tenantId|"payload"|Bearer |mongodb:\/\// - whose whole
// job is to prove the health payload does NOT carry a token. Flagging those makes the gate fire
// on the proof that the leak is absent. So an occurrence is excused only when the very next
// character is a regex alternation or the closing delimiter; `Bearer eyJ...` still fails.
function isOnlyRegexAlternation(source, fragment) {
  for (let index = source.indexOf(fragment); index !== -1; index = source.indexOf(fragment, index + 1)) {
    const next = source[index + fragment.length];
    const previous = source[index - 1];
    // Both sides, not just the trailing one. With only the trailing check, a credential whose
    // first character happens to be / - possible for non-JWT material - was excused. Inside the
    // negative assertion the fragment always sits between two pipes.
    if (previous !== '|') return false;
    if (next !== '|' && next !== '/') return false;
  }
  return true;
}

function scanForbiddenFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) continue;
    if (fragment === 'Bearer ' && isOnlyRegexAlternation(source, fragment)) continue;
    errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const alertsHealthSource = readRequiredFile(ALERTS_HEALTH_PATH);
const alertsHealthSpecSource = readRequiredFile(ALERTS_HEALTH_SPEC_PATH);
const tenantNegativeSpecSource = readRequiredFile(TENANT_NEGATIVE_SPEC_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireGapIds(result);
requireExactArray(result, 'readinessHooks', REQUIRED_HOOKS);
requireArrayContains(result, 'validationCommands', REQUIRED_VALIDATION_COMMANDS);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
requireFragments(ALERTS_HEALTH_PATH, alertsHealthSource, REQUIRED_HEALTH_FRAGMENTS);
requireFragments(ALERTS_HEALTH_SPEC_PATH, alertsHealthSpecSource, REQUIRED_HEALTH_SPEC_FRAGMENTS);
requireFragments(TENANT_NEGATIVE_SPEC_PATH, tenantNegativeSpecSource, REQUIRED_TENANT_NEGATIVE_FRAGMENTS);

scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(ALERTS_HEALTH_PATH, alertsHealthSource, ['redis://', 'rediss://', 'Bearer ']);
scanForbiddenFragments(ALERTS_HEALTH_SPEC_PATH, alertsHealthSpecSource, ['redis://', 'rediss://', 'Bearer ']);

if (errors.length) {
  console.error('Phase 10A alerts E2E remediation foundation check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 10A alerts E2E remediation foundation check passed.');
