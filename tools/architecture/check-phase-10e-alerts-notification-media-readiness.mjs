#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-10e-alerts-notification-media-readiness.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-10e-alerts-notification-media-readiness.md';

const REQUIRED_VALUES = {
  phase: '10E',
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
  productionReady: false,
  alertsRedisFanoutConfigured: true,
  alertsWebsocketRouteOwnershipConfigured: true,
  watchlistTargetConfiguredOrExplicitlyBlocked: true,
  notificationProviderConfiguredOrExplicitlyBlocked: true,
  privateMediaSigningConfiguredOrExplicitlyBlocked: true,
  notificationProviderConfigured: true,
  notificationProviderMode: 'qa-no-send-metadata-only',
  privateMediaBucketCreated: true,
  privateMediaBucketPublicAccess: 'prevented',
  privateMediaSigningConfigured: false,
  alertsDeepHealthImproved: true,
  alertsHealthLive: 'pass',
  alertsHealthReady: 'pass',
  alertsHealthDeep: 'warn',
};

const REQUIRED_DEPENDENCY_IDS = [
  'redis-fanout',
  'websocket-route-ownership',
  'watchlist-side-effect-readiness',
  'notification-provider-readiness',
  'private-media-signing',
];

const REQUIRED_VALIDATION_COMMANDS = [
  'node --test tools/architecture/check-phase-10e-alerts-notification-media-readiness.test.mjs',
  'node tools/architecture/check-phase-10e-alerts-notification-media-readiness.mjs',
  'pnpm --filter @veyviz/alerts exec jest src/health/alerts-health.controller.spec.ts --runInBand',
  'pnpm --filter @veyviz/alerts run build',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 10E',
  'notificationProviderConfigured=true',
  'notificationProviderMode=qa-no-send-metadata-only',
  'privateMediaBucketCreated=true',
  'privateMediaSigningConfigured=false',
  'alertsHealthLive=pass',
  'alertsHealthReady=pass',
  'alertsHealthDeep=warn',
  'publicIngressCreated=false',
  'productionReady=false',
  'No alert seeding',
  'No media object was read',
  'No media object was read and no URL was signed',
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
    errors.push(`Missing required Phase 10E file: ${filePath}`);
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
  const deepChecks = new Map((health?.deep?.checks ?? []).map((check) => [check?.name, check]));
  for (const [name, status] of [
    ['alerts.redis-fanout.deep', 'pass'],
    ['alerts.watchlist-side-effect.deep', 'pass'],
    ['alerts.notification.deep', 'pass'],
    ['alerts.media-signing.deep', 'warn'],
  ]) {
    if (deepChecks.get(name)?.status !== status) {
      errors.push(`${name} must be ${status}.`);
    }
  }
}

function requireRuntimeInventory(result) {
  const inventory = result?.liveRuntimeInventory;
  if (inventory?.alertsServiceDeployment?.status !== 'available') {
    errors.push('alertsServiceDeployment.status must be available.');
  }
  if (inventory?.alertsServiceDeployment?.readyReplicas !== 1) {
    errors.push('alertsServiceDeployment.readyReplicas must be 1.');
  }
  if (inventory?.alertsServiceDeployment?.availableReplicas !== 1) {
    errors.push('alertsServiceDeployment.availableReplicas must be 1.');
  }
  if (inventory?.alertsServiceDeployment?.serviceType !== 'ClusterIP') {
    errors.push('alertsServiceDeployment.serviceType must remain ClusterIP.');
  }
  if (inventory?.alertsServiceDeployment?.workloadIdentityAnnotationPresent !== false) {
    errors.push(
      'alertsServiceDeployment must honestly record missing Workload Identity annotation.',
    );
  }
  if (inventory?.alertsBucket?.objectMutationPerformed !== false) {
    errors.push('alertsBucket.objectMutationPerformed must be false.');
  }
  if (inventory?.alertsBucket?.objectReadPerformed !== false) {
    errors.push('alertsBucket.objectReadPerformed must be false.');
  }
  if (inventory?.alertsBucket?.signedUrlGenerated !== false) {
    errors.push('alertsBucket.signedUrlGenerated must be false.');
  }
  if (inventory?.alertsBucket?.publicMediaExposure !== false) {
    errors.push('alertsBucket.publicMediaExposure must be false.');
  }
  if (inventory?.publicIngress?.alertsServiceType !== 'ClusterIP') {
    errors.push('alerts service must remain ClusterIP.');
  }
}

function requireRollout(result) {
  const rollout = result?.rollouts?.alertsService;
  if (rollout?.status !== 'pass') errors.push('alertsService rollout must pass.');
  if (rollout?.readyReplicas !== 1 || rollout?.availableReplicas !== 1) {
    errors.push('alertsService rollout must record one ready and available replica.');
  }
  if (!String(rollout?.image ?? '').includes('@sha256:')) {
    errors.push('alertsService rollout image must use @sha256.');
  }
  if (!/^sha256:[a-f0-9]{64}$/.test(result?.alertsImage?.digest ?? '')) {
    errors.push('alertsImage.digest must be an immutable sha256 digest.');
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
  const statuses = new Map(dependencies.map((dependency) => [dependency?.id, dependency]));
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
  if (statuses.get('notification-provider-readiness')?.status !== 'pass') {
    errors.push('notification-provider-readiness must be pass.');
  }
  if (statuses.get('private-media-signing')?.status !== 'blocked') {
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
requireRuntimeInventory(result);
requireRollout(result);
requireDependencyReadiness(result);
requireValidationCommands(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);

scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);

if (errors.length) {
  console.error('Phase 10E alerts notification/media readiness check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 10E alerts notification/media readiness check passed.');
