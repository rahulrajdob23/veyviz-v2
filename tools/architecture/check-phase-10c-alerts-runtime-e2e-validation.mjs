#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-10c-alerts-runtime-e2e-validation.json';
const REPORT_PATH =
  args.get('--report') ??
  'docs/architecture/phase-10c-alerts-runtime-e2e-validation.md';
const ALERTS_HEALTH_PATH =
  args.get('--alerts-health') ?? 'services/alerts/src/health/alerts-health.controller.ts';
const ALERTS_HEALTH_SPEC_PATH =
  args.get('--alerts-health-spec') ?? 'services/alerts/src/health/alerts-health.controller.spec.ts';

const REQUIRED_VALUES = {
  phase: '10C',
  feature: 'alerts',
  projectId: 'veyviz-qa',
  namespace: 'veyviz-qa',
  targetEnvironment: 'non-production',
  liveMutationPerformed: true,
  dbMutationPerformed: false,
  alertSeedingPerformed: false,
  notificationSent: false,
  publicIngressChanged: false,
  secretValuesRead: false,
  watchlistMutationPerformed: false,
  apiGatewayMutationPerformed: false,
  productionReady: false,
  alertsImageBuiltAndPushed: true,
  alertsDeploymentPatched: true,
  alertsRolloutReady: true,
  alertsHealthLive: 'pass',
  alertsHealthReady: 'pass',
  readinessHooksLive: true,
};

const REQUIRED_DEPENDENCY_STATUSES = {
  redisFanoutStatus: ['pass', 'blocked'],
  websocketRouteOwnershipStatus: ['pass', 'blocked'],
  notificationProviderStatus: ['pass', 'blocked'],
  privateMediaSigningStatus: ['pass', 'blocked'],
  watchlistSideEffectStatus: ['pass', 'blocked'],
};

const REQUIRED_DEPENDENCY_IDS = [
  'redis-fanout',
  'websocket-route-ownership',
  'notification-provider-readiness',
  'private-media-signing',
  'watchlist-side-effect-readiness',
];

const REQUIRED_HEALTH_CHECKS = [
  'alerts.redis-fanout.deep',
  'alerts.websocket-route.deep',
  'alerts.notification.deep',
  'alerts.media-signing.deep',
  'alerts.watchlist-side-effect.deep',
];

const REQUIRED_VALIDATION_COMMANDS = [
  'node --test tools/architecture/check-phase-10c-alerts-runtime-e2e-validation.test.mjs',
  'node tools/architecture/check-phase-10c-alerts-runtime-e2e-validation.mjs',
  'pnpm --filter @veyviz/alerts run build',
  'pnpm --filter @veyviz/alerts run test -- alerts-health.controller.spec.ts --runInBand',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 10C',
  'productionReady=false',
  'alertsHealthLive`: `pass`',
  'alertsHealthReady`: `pass`',
  'alertsHealthDeep`: `warn`',
  'readinessHooksLive`: `true`',
  'redisFanoutStatus`: `blocked`',
  'websocketRouteOwnershipStatus`: `blocked`',
  'notificationProviderStatus`: `blocked`',
  'privateMediaSigningStatus`: `blocked`',
  'watchlistSideEffectStatus`: `blocked`',
  'Rollback if needed',
  'No alert seeding',
  'No Redis credentials were read',
];

const REQUIRED_HEALTH_SOURCE_FRAGMENTS = [
  'alerts.redis-fanout.deep',
  'alerts.websocket-route.deep',
  'alerts.notification.deep',
  'alerts.media-signing.deep',
  'alerts.watchlist-side-effect.deep',
  'TWILIO_AUTH_TOKEN_FILE',
  'SMTP_PASSWORD_FILE',
  'GOOGLE_APPLICATION_CREDENTIALS_FILE',
  'INTERNAL_SERVICE_TOKEN_FILE',
  'metadata-only',
  'redisCredentialsExposed: false',
  'internalTokensExposed: false',
];

const REQUIRED_HEALTH_SPEC_FRAGMENTS = [
  'passes readiness hooks when complete metadata-only provider signals exist',
  'keeps partial notification, media, and watchlist metadata as warn',
  'WATCHLIST_REDIS_URL_FILE',
  'TWILIO_AUTH_TOKEN_FILE',
  'GOOGLE_APPLICATION_CREDENTIALS_FILE',
  'WATCHLIST_SERVICE_PORT',
  'redisCredentialsExposed: false',
  'internalTokensExposed: false',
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
    errors.push(`Missing required Phase 10C file: ${filePath}`);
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

function requireDependencyStatuses(result) {
  if (!result) return;
  for (const [key, allowed] of Object.entries(REQUIRED_DEPENDENCY_STATUSES)) {
    if (!allowed.includes(result[key])) {
      errors.push(`${key} must be one of: ${allowed.join(', ')}.`);
    }
  }
}

function requireLiveHealth(result) {
  const health = result?.alertsTcpHealth;
  if (result?.alertsHealthDeep !== 'pass' && result?.alertsHealthDeep !== 'warn') {
    errors.push('alertsHealthDeep must be pass or warn.');
  }
  if (health?.live?.status !== result?.alertsHealthLive) {
    errors.push('alertsTcpHealth.live.status must match alertsHealthLive.');
  }
  if (health?.ready?.status !== result?.alertsHealthReady) {
    errors.push('alertsTcpHealth.ready.status must match alertsHealthReady.');
  }
  if (health?.deep?.status !== result?.alertsHealthDeep) {
    errors.push('alertsTcpHealth.deep.status must match alertsHealthDeep.');
  }
  const deepCheckNames = new Set((health?.deep?.checks ?? []).map((check) => check?.name));
  for (const checkName of REQUIRED_HEALTH_CHECKS) {
    if (!deepCheckNames.has(checkName)) {
      errors.push(`alertsTcpHealth.deep.checks must include ${checkName}.`);
    }
  }
}

function requireDeploymentEvidence(result) {
  const image = result?.alertsImage;
  const patch = result?.alertsDeploymentPatch;
  const rollout = result?.alertsRollout;
  if (!/^sha256:[a-f0-9]{64}$/.test(image?.digest ?? '')) {
    errors.push('alertsImage.digest must be an immutable sha256 digest.');
  }
  if (!String(image?.imageByDigest ?? '').includes('@sha256:')) {
    errors.push('alertsImage.imageByDigest must use @sha256.');
  }
  if (patch?.patchMode !== 'env-preserving image-only digest patch') {
    errors.push('alertsDeploymentPatch.patchMode must document env-preserving image-only digest patch.');
  }
  if (patch?.readyReplicas !== 1 || patch?.availableReplicas !== 1) {
    errors.push('alertsDeploymentPatch must record one ready and available replica.');
  }
  if (rollout?.status !== 'pass') errors.push('alertsRollout.status must be pass.');
  if (rollout?.observedImage !== image?.imageByDigest) {
    errors.push('alertsRollout.observedImage must match alertsImage.imageByDigest.');
  }
}

function requireDependencyReadiness(result) {
  const dependencies = result?.dependencyReadiness;
  if (!Array.isArray(dependencies)) {
    errors.push('dependencyReadiness must be an array.');
    return;
  }
  const ids = dependencies.map((dependency) => dependency?.id);
  if (JSON.stringify(ids) !== JSON.stringify(REQUIRED_DEPENDENCY_IDS)) {
    errors.push(`dependencyReadiness ids must be exactly ${REQUIRED_DEPENDENCY_IDS.join(' | ')}.`);
  }
  for (const dependency of dependencies) {
    if (dependency?.status !== 'pass' && dependency?.status !== 'blocked') {
      errors.push(`${dependency?.id ?? 'dependency'}.status must be pass or blocked.`);
    }
    if (!dependency?.evidence || (dependency?.status === 'blocked' && !dependency?.blocker)) {
      errors.push(`${dependency?.id ?? 'dependency'} must include evidence and blocker when blocked.`);
    }
  }
}

function requireRuntimeInventory(result) {
  const inventory = result?.liveRuntimeInventory;
  if (inventory?.alertsServiceDeployment?.status !== 'available') {
    errors.push('liveRuntimeInventory.alertsServiceDeployment.status must be available.');
  }
  if (inventory?.alertsServiceDeployment?.imageDigest !== result?.alertsImage?.digest) {
    errors.push('liveRuntimeInventory alerts image digest must match alertsImage.digest.');
  }
  if (inventory?.apiGatewayDeployment?.alertsWebsocketEnabled !== false) {
    errors.push('liveRuntimeInventory.apiGatewayDeployment.alertsWebsocketEnabled must be false for current blocked evidence.');
  }
  if (inventory?.apiGatewayDeployment?.routeGroups !== 'reports') {
    errors.push('liveRuntimeInventory.apiGatewayDeployment.routeGroups must record reports.');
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

function requireValidationCommands(result) {
  const commands = result?.validationCommands;
  if (!Array.isArray(commands)) {
    errors.push('validationCommands must be an array.');
    return;
  }
  for (const expected of REQUIRED_VALIDATION_COMMANDS) {
    if (!commands.includes(expected)) errors.push(`validationCommands must include: ${expected}`);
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
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireDependencyStatuses(result);
requireDeploymentEvidence(result);
requireRuntimeInventory(result);
requireLiveHealth(result);
requireDependencyReadiness(result);
requireValidationCommands(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
requireFragments(ALERTS_HEALTH_PATH, alertsHealthSource, REQUIRED_HEALTH_SOURCE_FRAGMENTS);
requireFragments(ALERTS_HEALTH_SPEC_PATH, alertsHealthSpecSource, REQUIRED_HEALTH_SPEC_FRAGMENTS);

scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(ALERTS_HEALTH_PATH, alertsHealthSource, ['redis://', 'rediss://', 'Bearer ']);
scanForbiddenFragments(ALERTS_HEALTH_SPEC_PATH, alertsHealthSpecSource, ['redis://', 'rediss://', 'Bearer ']);

if (errors.length) {
  console.error('Phase 10C alerts runtime E2E validation check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 10C alerts runtime E2E validation check passed.');
