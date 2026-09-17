#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-10b-alerts-live-validation-result.json';
const REPORT_PATH =
  args.get('--report') ??
  'docs/architecture/phase-10b-alerts-live-validation-result.md';
const ALERTS_HEALTH_PATH =
  args.get('--alerts-health') ?? 'services/alerts/src/health/alerts-health.controller.ts';
const ALERTS_HEALTH_SPEC_PATH =
  args.get('--alerts-health-spec') ?? 'services/alerts/src/health/alerts-health.controller.spec.ts';
const TENANT_NEGATIVE_SPEC_PATH =
  args.get('--tenant-negative-spec') ??
  'apps/web/tests/e2e/product-readiness/alerts-tenant-negative.spec.ts';

const REQUIRED_VALUES = {
  phase: '10B',
  feature: 'alerts',
  projectId: 'veyviz-qa',
  namespace: 'veyviz-qa',
  targetEnvironment: 'non-production',
  liveMutationPerformed: false,
  dbMutationPerformed: false,
  publicIngressChanged: false,
  productionReady: false,
  secretValuesRead: false,
  operatorApprovedAlertSeeding: false,
};

const REQUIRED_STATUS_IDS = [
  'redis-fanout',
  'websocket-route-ownership',
  'notification-provider-readiness',
  'private-media-signing',
  'watchlist-side-effect-readiness',
  'tenant-negative-execution',
];

const REQUIRED_VALIDATION_COMMANDS = [
  'node --test tools/architecture/check-phase-10b-alerts-live-validation-result.test.mjs',
  'node tools/architecture/check-phase-10b-alerts-live-validation-result.mjs',
  'pnpm --filter @veyviz/alerts run build',
  'pnpm --filter @veyviz/alerts run test -- alerts-health.controller.spec.ts --runInBand',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 10B',
  'Alerts-Service Health',
  '`health.live`: `pass`',
  '`health.ready`: `pass`',
  '`health.deep`: `warn`',
  'Redis Fanout',
  'Websocket Route Ownership',
  'Notification Provider Readiness',
  'Private Media Signing',
  'Watchlist Side Effect Readiness',
  'Tenant-Negative Execution',
  'Status: `blocked`',
  'No live mutation',
  'No Redis credentials were read',
];

const REQUIRED_HEALTH_FRAGMENTS = [
  'alerts.redis-fanout.deep',
  'alerts.websocket-route.deep',
  'alerts.notification.deep',
  'alerts.media-signing.deep',
  'alerts.watchlist-side-effect.deep',
  'TWILIO_AUTH_TOKEN_FILE',
  'SMTP_PASSWORD_FILE',
  'GOOGLE_APPLICATION_CREDENTIALS_FILE',
  'INTERNAL_SERVICE_TOKEN_FILE',
  'allEnvPresent',
  'envEnabled',
  'metadata-only',
  'redisCredentialsExposed: false',
  'internalTokensExposed: false',
];

const REQUIRED_HEALTH_SPEC_FRAGMENTS = [
  'keeps partial notification, media, and watchlist metadata as warn',
  'passes readiness hooks when complete metadata-only provider signals exist',
  'TWILIO_AUTH_TOKEN_FILE',
  'GOOGLE_APPLICATION_CREDENTIALS_FILE',
  'WATCHLIST_SERVICE_PORT',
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
    errors.push(`Missing required Phase 10B file: ${filePath}`);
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

function requireReadinessStatuses(result) {
  const statuses = requireArray(result, 'readinessStatuses');
  const actual = statuses.map((status) => status?.id);
  if (JSON.stringify(actual) !== JSON.stringify(REQUIRED_STATUS_IDS)) {
    errors.push(`readinessStatuses must be exactly ${REQUIRED_STATUS_IDS.join(' | ')}.`);
  }
  for (const status of statuses) {
    if (status?.status !== 'blocked') {
      errors.push(`${status?.id ?? 'readinessStatus'}.status must remain blocked.`);
    }
    if (!status?.evidence || !status?.blocker) {
      errors.push(`${status?.id ?? 'readinessStatus'} must include evidence and blocker.`);
    }
  }
}

function requireValidationCommands(result) {
  const commands = requireArray(result, 'validationCommands');
  for (const expected of REQUIRED_VALIDATION_COMMANDS) {
    if (!commands.includes(expected)) errors.push(`validationCommands must include: ${expected}`);
  }
}

function requireLiveHealth(result) {
  const health = result?.alertsTcpHealth;
  if (health?.live?.status !== 'pass') errors.push('alertsTcpHealth.live.status must be pass.');
  if (health?.ready?.status !== 'pass') errors.push('alertsTcpHealth.ready.status must be pass.');
  if (health?.deep?.status !== 'warn') errors.push('alertsTcpHealth.deep.status must be warn.');
  if (
    health?.phase10aHookDeploymentStatus !==
    'blocked-deployed-qa-alerts-image-does-not-include-10a-readiness-hooks'
  ) {
    errors.push('alertsTcpHealth.phase10aHookDeploymentStatus must record the QA image blocker.');
  }
}

function requireRuntimeInventory(result) {
  const inventory = result?.liveRuntimeInventory;
  if (inventory?.alertsServiceDeployment?.status !== 'available') {
    errors.push('liveRuntimeInventory.alertsServiceDeployment.status must be available.');
  }
  if (inventory?.apiGatewayDeployment?.alertsWebsocketEnabled !== false) {
    errors.push('liveRuntimeInventory.apiGatewayDeployment.alertsWebsocketEnabled must be false.');
  }
  if (inventory?.webDeployment?.status !== 'absent') {
    errors.push('liveRuntimeInventory.webDeployment.status must be absent.');
  }
  if (inventory?.watchlistServiceDeployment?.status !== 'absent') {
    errors.push('liveRuntimeInventory.watchlistServiceDeployment.status must be absent.');
  }
  if (inventory?.redisService?.alertsRedisSecretOrUrlObserved !== false) {
    errors.push('liveRuntimeInventory.redisService.alertsRedisSecretOrUrlObserved must be false.');
  }
  if (inventory?.publicIngress?.status !== 'absent') {
    errors.push('liveRuntimeInventory.publicIngress.status must be absent.');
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
requireRuntimeInventory(result);
requireLiveHealth(result);
requireReadinessStatuses(result);
requireValidationCommands(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
requireFragments(ALERTS_HEALTH_PATH, alertsHealthSource, REQUIRED_HEALTH_FRAGMENTS);
requireFragments(ALERTS_HEALTH_SPEC_PATH, alertsHealthSpecSource, REQUIRED_HEALTH_SPEC_FRAGMENTS);
requireFragments(TENANT_NEGATIVE_SPEC_PATH, tenantNegativeSpecSource, REQUIRED_TENANT_NEGATIVE_FRAGMENTS);

scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(ALERTS_HEALTH_PATH, alertsHealthSource, ['redis://', 'rediss://', 'Bearer ']);
scanForbiddenFragments(ALERTS_HEALTH_SPEC_PATH, alertsHealthSpecSource, ['redis://', 'rediss://', 'Bearer ']);

if (errors.length) {
  console.error('Phase 10B alerts live validation result check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 10B alerts live validation result check passed.');
