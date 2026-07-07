#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-10d-alerts-dependency-enablement.json';
const REPORT_PATH =
  args.get('--report') ??
  'docs/architecture/phase-10d-alerts-dependency-enablement.md';

const REQUIRED_VALUES = {
  phase: '10D',
  feature: 'alerts',
  projectId: 'veyviz-qa',
  namespace: 'veyviz-qa',
  targetEnvironment: 'non-production',
  liveMutationPerformed: true,
  dbMutationPerformed: false,
  alertSeedingPerformed: false,
  notificationSent: false,
  publicIngressCreated: false,
  publicIngressChanged: false,
  secretValuesRead: false,
  watchlistMutationPerformed: false,
  productionReady: false,
  alertsRedisFanoutConfigured: true,
  alertsWebsocketRouteOwnershipConfigured: true,
  watchlistTargetConfiguredOrExplicitlyBlocked: true,
  notificationProviderConfiguredOrExplicitlyBlocked: true,
  privateMediaSigningConfiguredOrExplicitlyBlocked: true,
  alertsDeepHealthImproved: true,
  alertsHealthLive: 'pass',
  alertsHealthReady: 'pass',
};

const REQUIRED_DEPENDENCY_IDS = [
  'redis-fanout',
  'websocket-route-ownership',
  'watchlist-side-effect-readiness',
  'notification-provider-readiness',
  'private-media-signing',
];

const REQUIRED_VALIDATION_COMMANDS = [
  'node --test tools/architecture/check-phase-10d-alerts-dependency-enablement.test.mjs',
  'node tools/architecture/check-phase-10d-alerts-dependency-enablement.mjs',
  'pnpm --filter @veyviz/alerts run build',
  'pnpm --filter @veyviz/api-gateway run build',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 10D',
  'alertsRedisFanoutConfigured=true',
  'alertsWebsocketRouteOwnershipConfigured=true',
  'watchlistTargetConfiguredOrExplicitlyBlocked=true',
  'notificationProviderConfiguredOrExplicitlyBlocked=true',
  'privateMediaSigningConfiguredOrExplicitlyBlocked=true',
  'alertsDeepHealthImproved=true',
  'alertsHealthLive=pass',
  'alertsHealthReady=pass',
  'alertsHealthDeep=warn',
  'publicIngressCreated=false',
  'productionReady=false',
  'No alert seeding',
  'No approved QA notification provider metadata',
  'No approved QA private alert media signing metadata',
  'Rollback if needed',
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
  'Bearer ',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 10D file: ${filePath}`);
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

function requireHealth(result) {
  if (!result) return;
  if (!['pass', 'warn'].includes(result.alertsHealthDeep)) {
    errors.push('alertsHealthDeep must be pass or warn.');
  }
  const health = result.alertsTcpHealth;
  if (health?.live?.status !== result.alertsHealthLive) {
    errors.push('alertsTcpHealth.live.status must match alertsHealthLive.');
  }
  if (health?.ready?.status !== result.alertsHealthReady) {
    errors.push('alertsTcpHealth.ready.status must match alertsHealthReady.');
  }
  if (health?.deep?.status !== result.alertsHealthDeep) {
    errors.push('alertsTcpHealth.deep.status must match alertsHealthDeep.');
  }
  const deepChecks = new Map(
    (health?.deep?.checks ?? []).map((check) => [check?.name, check]),
  );
  for (const [name, status] of [
    ['alerts.redis-fanout.deep', 'pass'],
    ['alerts.watchlist-side-effect.deep', 'pass'],
    ['alerts.notification.deep', 'warn'],
    ['alerts.media-signing.deep', 'warn'],
  ]) {
    if (deepChecks.get(name)?.status !== status) {
      errors.push(`${name} must be ${status}.`);
    }
  }
}

function requireGatewayEvidence(result) {
  const gateway = result?.gatewayHealth;
  if (gateway?.live !== 'pass') errors.push('gatewayHealth.live must be pass.');
  if (gateway?.ready !== 'pass') errors.push('gatewayHealth.ready must be pass.');
  if (!['pass', 'warn'].includes(gateway?.deep)) {
    errors.push('gatewayHealth.deep must be pass or warn.');
  }
  if (gateway?.routeGroups !== 'core,alerts,reports') {
    errors.push('gatewayHealth.routeGroups must be core,alerts,reports.');
  }
  if (gateway?.alertsWebsocketEnabled !== true) {
    errors.push('gatewayHealth.alertsWebsocketEnabled must be true.');
  }
  const ws = gateway?.websocketOwnershipProbe;
  if (ws?.status !== 'pass' || !String(ws?.response ?? '').includes('403')) {
    errors.push('websocketOwnershipProbe must record a passing 403 ownership proof.');
  }
  if (ws?.authShortcutUsed !== false || ws?.tenantBypassUsed !== false) {
    errors.push('websocketOwnershipProbe must not use auth shortcut or tenant bypass.');
  }
}

function requireRuntimeInventory(result) {
  const inventory = result?.liveRuntimeInventory;
  if (inventory?.alertsServiceDeployment?.status !== 'available') {
    errors.push('alertsServiceDeployment.status must be available.');
  }
  if (inventory?.apiGatewayDeployment?.status !== 'available') {
    errors.push('apiGatewayDeployment.status must be available.');
  }
  if (inventory?.apiGatewayDeployment?.alertsWebsocketEnabled !== true) {
    errors.push('apiGatewayDeployment.alertsWebsocketEnabled must be true.');
  }
  if (inventory?.watchlistServiceDeployment?.status !== 'available') {
    errors.push('watchlistServiceDeployment.status must be available.');
  }
  if (inventory?.redisService?.alertsRedisMetadataObserved !== true) {
    errors.push('redisService.alertsRedisMetadataObserved must be true.');
  }
  if (inventory?.publicIngress?.status !== 'absent') {
    errors.push('public ingress must remain absent.');
  }
}

function requireRollouts(result) {
  for (const key of ['alertsService', 'apiGateway', 'watchlistService']) {
    const rollout = result?.rollouts?.[key];
    if (rollout?.status !== 'pass') errors.push(`${key} rollout must pass.`);
    if (rollout?.readyReplicas !== 1 || rollout?.availableReplicas !== 1) {
      errors.push(`${key} must record one ready and available replica.`);
    }
  }
  const digest = result?.watchlistImage?.digest;
  if (!/^sha256:[a-f0-9]{64}$/.test(digest ?? '')) {
    errors.push('watchlistImage.digest must be an immutable sha256 digest.');
  }
  if (!String(result?.watchlistImage?.imageByDigest ?? '').includes('@sha256:')) {
    errors.push('watchlistImage.imageByDigest must use @sha256.');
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
    if (!['pass', 'blocked'].includes(dependency?.status)) {
      errors.push(`${dependency?.id ?? 'dependency'}.status must be pass or blocked.`);
    }
    if (!dependency?.evidence) {
      errors.push(`${dependency?.id ?? 'dependency'} must include evidence.`);
    }
    if (dependency?.status === 'blocked' && !dependency?.blocker) {
      errors.push(`${dependency?.id ?? 'dependency'} must include blocker when blocked.`);
    }
  }
  if (dependencies.find((dependency) => dependency.id === 'notification-provider-readiness')?.status !== 'blocked') {
    errors.push('notification-provider-readiness must remain honestly blocked.');
  }
  if (dependencies.find((dependency) => dependency.id === 'private-media-signing')?.status !== 'blocked') {
    errors.push('private-media-signing must remain honestly blocked.');
  }
}

function requireValidationCommands(result) {
  const commands = result?.validationCommands;
  if (!Array.isArray(commands)) {
    errors.push('validationCommands must be an array.');
    return;
  }
  for (const expected of REQUIRED_VALIDATION_COMMANDS) {
    if (!commands.includes(expected)) {
      errors.push(`validationCommands must include: ${expected}`);
    }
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

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireHealth(result);
requireGatewayEvidence(result);
requireRuntimeInventory(result);
requireRollouts(result);
requireDependencyReadiness(result);
requireValidationCommands(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);

scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);

if (errors.length) {
  console.error('Phase 10D alerts dependency enablement check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 10D alerts dependency enablement check passed.');
