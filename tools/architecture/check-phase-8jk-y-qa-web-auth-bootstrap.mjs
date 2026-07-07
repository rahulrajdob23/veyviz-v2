#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-8jk-y-qa-web-auth-bootstrap.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-8jk-y-qa-web-auth-bootstrap.md';

const REQUIRED_VALIDATION_COMMANDS = [
  'node --test tools/architecture/check-phase-8jk-y-qa-web-auth-bootstrap.test.mjs',
  'node tools/architecture/check-phase-8jk-y-qa-web-auth-bootstrap.mjs',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'pnpm run contracts:guardrails',
  'node tools/security/secret-hygiene-check.mjs',
  'node tools/security/docker-build-context-check.mjs',
  'git diff --check',
  'git diff --cached --check',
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

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
  'BEGIN OPENSSH PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'mongodb://',
  'mongodb+srv://',
  'redis://',
  'rediss://',
  'Bearer ',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 8JK-Y QA Web Auth Bootstrap',
  'readyFor8J8K8LExecution=false',
  'Service/web',
  'ClusterIP',
  'error=keycloak',
  'GCP Secret Manager was checked',
  'veyviz-qa-keycloak-admin-bootstrap',
  'Keycloak admin password is unavailable from GCP secrets.',
  'No Playwright storage-state files were generated or committed.',
  'No public ingress, DNS, TLS',
  'Do not run Phase 8J, 8K, or 8L yet.',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 8JK-Y file: ${filePath}`);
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

function requireArtifact(result) {
  if (!result) return;

  requireEqual(result.phase, '8JK-Y', 'phase');
  requireEqual(result.objective, 'bootstrap-qa-web-auth-execution-target-if-safely-possible', 'objective');
  requireEqual(result.projectId, 'veyviz-qa', 'projectId');
  requireEqual(result.cluster, 'veyviz-qa-gke-asia-south1', 'cluster');
  requireEqual(result.context, 'gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1', 'context');
  requireEqual(result.namespace, 'veyviz-qa', 'namespace');
  requireExactArray(result.namespacesTouched, ['veyviz-qa'], 'namespacesTouched');

  requireEqual(result.liveMutationPerformed, true, 'liveMutationPerformed');
  requireEqual(result.qaWebTargetAvailable, true, 'qaWebTargetAvailable');
  requireEqual(result.qaAuthTenantPairAvailable, false, 'qaAuthTenantPairAvailable');
  requireEqual(result.readyFor8J8K8LExecution, false, 'readyFor8J8K8LExecution');
  requireEqual(result.publicIngressCreated, false, 'publicIngressCreated');
  requireEqual(result.secretValuesPrinted, false, 'secretValuesPrinted');
  requireEqual(result.storageStatesCommitted, false, 'storageStatesCommitted');
  requireEqual(result.tenantAReadOnlyStorageStateCreated, false, 'tenantAReadOnlyStorageStateCreated');
  requireEqual(result.tenantBReadOnlyStorageStateCreated, false, 'tenantBReadOnlyStorageStateCreated');

  for (const key of REQUIRED_FORBIDDEN_FALSE_FLAGS) {
    requireEqual(result.forbiddenMutationStatus?.[key], false, `forbiddenMutationStatus.${key}`);
  }

  requireEqual(result.qaWebTargetStatus?.webDockerfileUsed, 'apps/web/Dockerfile', 'webDockerfileUsed');
  requireEqual(result.qaWebTargetStatus?.webImageBuilt, true, 'webImageBuilt');
  requireEqual(result.qaWebTargetStatus?.webImagePushed, true, 'webImagePushed');
  requireEqual(result.qaWebTargetStatus?.webDeploymentExists, true, 'webDeploymentExists');
  requireEqual(result.qaWebTargetStatus?.webDeploymentCreatedOrUpdated, true, 'webDeploymentCreatedOrUpdated');
  requireEqual(result.qaWebTargetStatus?.webDeploymentAvailable, true, 'webDeploymentAvailable');
  requireEqual(result.qaWebTargetStatus?.webServiceExists, true, 'webServiceExists');
  requireEqual(result.qaWebTargetStatus?.webServiceCreatedOrUpdated, true, 'webServiceCreatedOrUpdated');
  requireEqual(result.qaWebTargetStatus?.webServiceType, 'ClusterIP', 'webServiceType');
  requireEqual(result.qaWebTargetStatus?.webPortForwardVerified, true, 'webPortForwardVerified');
  requireEqual(result.qaWebTargetStatus?.webLoginStatus, 200, 'webLoginStatus');
  requireArrayIncludes(result.qaWebTargetStatus?.nextAuthProvidersObserved, ['keycloak'], 'nextAuthProvidersObserved');

  if (!String(result.qaWebTargetStatus?.webImage ?? '').includes('@sha256:')) {
    errors.push('qaWebTargetStatus.webImage must use an immutable digest.');
  }

  requireEqual(result.qaAuthTenantPairStatus?.keycloakDeploymentExists, false, 'keycloakDeploymentExists');
  requireEqual(result.qaAuthTenantPairStatus?.keycloakServiceExists, false, 'keycloakServiceExists');
  requireEqual(result.qaAuthTenantPairStatus?.keycloakAdminPathAvailable, false, 'keycloakAdminPathAvailable');
  requireEqual(result.qaAuthTenantPairStatus?.gcpSecretManagerChecked, true, 'gcpSecretManagerChecked');
  requireEqual(result.qaAuthTenantPairStatus?.gcpSecretManagerProject, 'veyviz-qa', 'gcpSecretManagerProject');
  requireEqual(
    result.qaAuthTenantPairStatus?.keycloakAdminBootstrapSecretExists,
    true,
    'keycloakAdminBootstrapSecretExists',
  );
  requireEqual(
    result.qaAuthTenantPairStatus?.keycloakAdminBootstrapSecretName,
    'veyviz-qa-keycloak-admin-bootstrap',
    'keycloakAdminBootstrapSecretName',
  );
  requireEqual(
    result.qaAuthTenantPairStatus?.keycloakAdminBootstrapEnabledVersionAvailable,
    false,
    'keycloakAdminBootstrapEnabledVersionAvailable',
  );
  requireEqual(
    result.qaAuthTenantPairStatus?.keycloakAdminBootstrapAccessibleVersionAvailable,
    false,
    'keycloakAdminBootstrapAccessibleVersionAvailable',
  );
  requireEqual(
    result.qaAuthTenantPairStatus?.keycloakAdminPasswordAvailableFromGcpSecrets,
    false,
    'keycloakAdminPasswordAvailableFromGcpSecrets',
  );
  requireEqual(result.qaAuthTenantPairStatus?.gcpSecretValuePrinted, false, 'gcpSecretValuePrinted');
  requireEqual(result.qaAuthTenantPairStatus?.tenantAReadOnlyPrincipalAvailable, false, 'tenantAReadOnlyPrincipalAvailable');
  requireEqual(result.qaAuthTenantPairStatus?.tenantBReadOnlyPrincipalAvailable, false, 'tenantBReadOnlyPrincipalAvailable');
  requireEqual(result.qaAuthTenantPairStatus?.tenantOrUserCreated, false, 'tenantOrUserCreated');
  if (!String(result.qaAuthTenantPairStatus?.blocker ?? '').includes('No real Keycloak')) {
    errors.push('qaAuthTenantPairStatus.blocker must name the missing real Keycloak path.');
  }
  if (!String(result.qaAuthTenantPairStatus?.blocker ?? '').includes('no enabled/accesssible version')) {
    errors.push('qaAuthTenantPairStatus.blocker must name the missing Secret Manager version.');
  }

  requireExactArray(result.storageStateStatus?.localStorageStateFilesCreated, [], 'localStorageStateFilesCreated');
  requireEqual(result.storageStateStatus?.localStorageStateDirectory, '.tmp-phase-8jk-y-auth', 'localStorageStateDirectory');

  requireEqual(result.liveEvidence?.servicesObserved?.web, 'ClusterIP', 'liveEvidence.servicesObserved.web');
  requireEqual(result.liveEvidence?.keycloakServiceObserved, false, 'liveEvidence.keycloakServiceObserved');
  requireEqual(result.liveEvidence?.artifactRegistryWebImageObserved, true, 'liveEvidence.artifactRegistryWebImageObserved');
  requireExactArray(result.liveEvidence?.ingressObjectsObserved, [], 'ingressObjectsObserved');
  for (const [service, serviceType] of Object.entries(result.liveEvidence?.servicesObserved ?? {})) {
    if (serviceType !== 'ClusterIP') errors.push(`${service} service type must be ClusterIP.`);
  }

  if (!String(result.executionBlocker ?? '').includes('no real Keycloak/admin path')) {
    errors.push('executionBlocker must name the missing Keycloak/admin path.');
  }
  if (!String(result.executionBlocker ?? '').includes('tenant A/B read-only principals')) {
    errors.push('executionBlocker must name the missing tenant A/B principals.');
  }

  requireExactArray(result.validationCommands, REQUIRED_VALIDATION_COMMANDS, 'validationCommands');
  requireExactArray(result.phase8J8K8LCommandsRun, [], 'phase8J8K8LCommandsRun');
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireArtifact(result);
requireReportFragments(reportSource);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);

if (errors.length > 0) {
  console.error('Phase 8JK-Y QA web auth bootstrap check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 8JK-Y QA web auth bootstrap check passed.');
