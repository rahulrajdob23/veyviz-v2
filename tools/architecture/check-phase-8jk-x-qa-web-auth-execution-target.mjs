#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-8jk-x-qa-web-auth-execution-target.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-8jk-x-qa-web-auth-execution-target.md';

const REQUIRED_VALIDATION_COMMANDS = [
  'node --test tools/architecture/check-phase-8jk-x-qa-web-auth-execution-target.test.mjs',
  'node tools/architecture/check-phase-8jk-x-qa-web-auth-execution-target.mjs',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_FALSE_FLAGS = [
  'liveMutationPerformed',
  'qaWebTargetAvailable',
  'qaAuthTenantPairAvailable',
  'tenantAReadOnlyStorageStateCreated',
  'tenantBReadOnlyStorageStateCreated',
  'storageStatesCommitted',
  'secretValuesPrinted',
  'publicIngressCreated',
  'readyFor8J8K8LExecution',
];

const REQUIRED_FORBIDDEN_FALSE_FLAGS = [
  'publicIngressCreated',
  'dnsChanged',
  'tlsChanged',
  'productionCustomerDataTouched',
  'secretValuesPrinted',
  'apiGatewayOrAuthMiddlewareChanged',
  'tenantSemanticShortcutAdded',
  'authDisabled',
  'businessDbFixtureSeeded',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 8JK-X QA Web Auth Execution Target',
  'readyFor8J8K8LExecution=false',
  'No `web` image package was observed.',
  'No live mutation was performed.',
  'No Playwright storage-state files were generated.',
  'No storage-state files were committed.',
  'No public ingress, DNS, TLS',
  'No `web` Deployment or Service was created or updated.',
  'No Keycloak realm, tenant, user, password, client, or session was created.',
  'QA web/auth execution target is not usable',
  'Build and push an approved QA `web` image',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
  'BEGIN OPENSSH PRIVATE KEY',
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

const MUTATING_COMMAND_FRAGMENTS = [
  'kubectl apply',
  'kubectl create',
  'kubectl patch',
  'kubectl edit',
  'kubectl delete',
  'kubectl scale',
  'kubectl rollout restart',
  'gcloud secrets versions access',
  'gcloud container clusters delete',
  'gcloud compute',
  'gcloud dns',
  'kcadm',
  'set-password',
  'docker build',
  'docker push',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 8JK-X file: ${filePath}`);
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

function requireEqual(actual, expected, label) {
  if (actual !== expected) errors.push(`${label} must be ${JSON.stringify(expected)}.`);
}

function requireArrayIncludes(array, expected, label) {
  if (!Array.isArray(array)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  for (const value of expected) {
    if (!array.includes(value)) errors.push(`${label} must include ${value}.`);
  }
}

function requireExactArray(array, expected, label) {
  if (!Array.isArray(array)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  if (JSON.stringify(array) !== JSON.stringify(expected)) {
    errors.push(`${label} must be exactly ${expected.join(' | ')}.`);
  }
}

function scanForbiddenFragments(filePath, source, fragments, label = 'forbidden fragment') {
  for (const fragment of fragments) {
    if (source.includes(fragment)) errors.push(`${filePath} contains ${label}: ${fragment}`);
  }
}

function requireReportFragments(reportSource) {
  for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
    if (!reportSource.includes(fragment)) errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

function requireNoMutatingCommands(commands) {
  const source = Array.isArray(commands) ? commands.join('\n') : '';
  scanForbiddenFragments('commandsExecuted', source, MUTATING_COMMAND_FRAGMENTS, 'mutating command');
}

function requireArtifact(result) {
  if (!result) return;

  requireEqual(result.phase, '8JK-X', 'phase');
  requireEqual(result.objective, 'create-or-prove-qa-web-auth-execution-target', 'objective');
  requireEqual(result.projectId, 'veyviz-qa', 'projectId');
  requireEqual(result.cluster, 'veyviz-qa-gke-asia-south1', 'cluster');
  requireEqual(result.context, 'gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1', 'context');
  requireEqual(result.namespace, 'veyviz-qa', 'namespace');
  requireExactArray(result.namespacesTouched, ['veyviz-qa'], 'namespacesTouched');

  for (const key of REQUIRED_FALSE_FLAGS) {
    requireEqual(result[key], false, key);
  }

  for (const key of REQUIRED_FORBIDDEN_FALSE_FLAGS) {
    requireEqual(result.forbiddenMutationStatus?.[key], false, `forbiddenMutationStatus.${key}`);
  }

  requireEqual(result.qaWebTargetStatus?.webDeploymentExists, false, 'webDeploymentExists');
  requireEqual(result.qaWebTargetStatus?.webServiceExists, false, 'webServiceExists');
  requireEqual(result.qaWebTargetStatus?.webServiceType, 'absent', 'webServiceType');
  requireEqual(
    result.qaWebTargetStatus?.webImageFoundInQaArtifactRegistry,
    false,
    'webImageFoundInQaArtifactRegistry',
  );
  requireEqual(
    result.qaWebTargetStatus?.existingDeployAssetsOrImagesUsable,
    false,
    'existingDeployAssetsOrImagesUsable',
  );
  requireEqual(
    result.qaWebTargetStatus?.webDeploymentCreatedOrUpdated,
    false,
    'webDeploymentCreatedOrUpdated',
  );
  requireEqual(
    result.qaWebTargetStatus?.webServiceCreatedOrUpdated,
    false,
    'webServiceCreatedOrUpdated',
  );

  requireEqual(result.qaAuthTenantPairStatus?.keycloakDeploymentExists, false, 'keycloakDeploymentExists');
  requireEqual(result.qaAuthTenantPairStatus?.keycloakServiceExists, false, 'keycloakServiceExists');
  requireEqual(
    result.qaAuthTenantPairStatus?.keycloakAdminPathAvailable,
    false,
    'keycloakAdminPathAvailable',
  );
  requireEqual(
    result.qaAuthTenantPairStatus?.tenantAReadOnlyPrincipalAvailable,
    false,
    'tenantAReadOnlyPrincipalAvailable',
  );
  requireEqual(
    result.qaAuthTenantPairStatus?.tenantBReadOnlyPrincipalAvailable,
    false,
    'tenantBReadOnlyPrincipalAvailable',
  );
  requireEqual(result.qaAuthTenantPairStatus?.tenantOrUserCreated, false, 'tenantOrUserCreated');

  requireExactArray(
    result.storageStateStatus?.localStorageStateFilesCreated,
    [],
    'localStorageStateFilesCreated',
  );
  requireEqual(
    result.storageStateStatus?.localStorageStateDirectory,
    '.tmp-phase-8jk-x-auth',
    'localStorageStateDirectory',
  );

  requireArrayIncludes(
    result.liveReadOnlyEvidence?.deploymentsObserved,
    [
      'alerts-service',
      'api-gateway',
      'qa-core-nats-reports',
      'qa-smoke-jwks',
      'recordings-service',
      'reports-service',
      'topology-health-redis',
      'topology-service',
    ],
    'deploymentsObserved',
  );
  if (result.liveReadOnlyEvidence?.deploymentsObserved?.includes('web')) {
    errors.push('deploymentsObserved must not include web when qaWebTargetAvailable is false.');
  }
  requireArrayIncludes(
    result.liveReadOnlyEvidence?.artifactRegistryPackagesObserved,
    ['alerts', 'api-gateway', 'recordings', 'reports', 'topology'],
    'artifactRegistryPackagesObserved',
  );
  if (result.liveReadOnlyEvidence?.artifactRegistryPackagesObserved?.includes('web')) {
    errors.push('artifactRegistryPackagesObserved must not include web.');
  }
  requireEqual(result.liveReadOnlyEvidence?.webPackageObserved, false, 'webPackageObserved');
  requireExactArray(result.liveReadOnlyEvidence?.ingressObjectsObserved, [], 'ingressObjectsObserved');
  for (const [service, serviceType] of Object.entries(result.liveReadOnlyEvidence?.servicesObserved ?? {})) {
    if (serviceType !== 'ClusterIP') errors.push(`${service} service type must be ClusterIP.`);
  }

  if (!String(result.executionBlocker ?? '').includes('no web Deployment/Service/image')) {
    errors.push('executionBlocker must name the missing web target.');
  }
  if (!String(result.executionBlocker ?? '').includes('no Keycloak/admin')) {
    errors.push('executionBlocker must name the missing Keycloak/admin path.');
  }

  requireExactArray(result.validationCommands, REQUIRED_VALIDATION_COMMANDS, 'validationCommands');
  requireNoMutatingCommands(result.commandsExecuted);
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireArtifact(result);
requireReportFragments(reportSource);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);

if (errors.length > 0) {
  console.error('Phase 8JK-X QA web auth execution target check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 8JK-X QA web auth execution target check passed.');
