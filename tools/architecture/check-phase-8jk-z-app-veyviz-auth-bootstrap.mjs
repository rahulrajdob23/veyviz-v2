#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-8jk-z-app-veyviz-auth-bootstrap.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-8jk-z-app-veyviz-auth-bootstrap.md';

const REQUIRED_VALIDATION_COMMANDS = [
  'node --test tools/architecture/check-phase-8jk-z-app-veyviz-auth-bootstrap.test.mjs',
  'node tools/architecture/check-phase-8jk-z-app-veyviz-auth-bootstrap.mjs',
  'git diff --check',
  'git diff --cached --check',
  'node tools/security/secret-hygiene-check.mjs',
];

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

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 8JK-Z file: ${filePath}`);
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
  if (actual !== expected) {
    errors.push(`${label} must be ${JSON.stringify(expected)}.`);
  }
}

function requireArrayIncludes(actual, expected, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  for (const value of expected) {
    if (!actual.includes(value)) {
      errors.push(`${label} must include ${value}.`);
    }
  }
}

function requireExactArray(actual, expected, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    errors.push(`${label} must be exactly ${expected.join(' | ')}.`);
  }
}

function requireFragment(source, fragment, filePath) {
  if (!source.includes(fragment)) {
    errors.push(`${filePath} must include: ${fragment}`);
  }
}

function scanForbidden(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

if (result) {
  requireEqual(result.phase, '8JK-Z', 'phase');
  requireEqual(
    result.objective,
    'hub.veyviz.com public web/auth bootstrap before 8J/8K/8L execution',
    'objective',
  );
  requireEqual(result.projectId, 'veyviz-qa', 'projectId');
  requireEqual(result.namespace, 'veyviz-qa', 'namespace');
  requireEqual(result.liveMutationPerformed, true, 'liveMutationPerformed');
  requireEqual(result.staticIpReserved, true, 'staticIpReserved');
  requireEqual(result.staticIpName, 'app-veyviz-com-ip', 'staticIpName');
  requireEqual(result.staticIpAddress, '8.233.159.30', 'staticIpAddress');
  requireEqual(result.dnsActionRequired, 'A hub.veyviz.com -> 8.233.159.30', 'dnsActionRequired');
  requireEqual(result.dnsObserved?.matchesStaticIp, false, 'dnsObserved.matchesStaticIp');
  requireEqual(result.publicIngressCreated, true, 'publicIngressCreated');
  requireEqual(result.managedCertificateCreated, true, 'managedCertificateCreated');
  requireEqual(result.managedCertificateStatus, 'Provisioning', 'managedCertificateStatus');
  requireEqual(result.ingressAddress, '8.233.159.30', 'ingressAddress');
  requireEqual(result.ingressBackendsHealthy?.web, true, 'ingressBackendsHealthy.web');
  requireEqual(result.ingressBackendsHealthy?.keycloak, true, 'ingressBackendsHealthy.keycloak');
  requireEqual(
    result.keycloakBootstrap?.realKeycloakUsed,
    true,
    'keycloakBootstrap.realKeycloakUsed',
  );
  requireEqual(
    result.keycloakBootstrap?.tenantATokenStatusViaPortForward,
    200,
    'tenantATokenStatusViaPortForward',
  );
  requireEqual(
    result.keycloakBootstrap?.tenantBTokenStatusViaPortForward,
    200,
    'tenantBTokenStatusViaPortForward',
  );
  requireArrayIncludes(
    result.keycloakBootstrap?.realmsCreatedOrUpdated,
    ['qa-tenant-a', 'qa-tenant-b'],
    'realmsCreatedOrUpdated',
  );
  requireArrayIncludes(
    result.keycloakBootstrap?.tenantUsersCreatedOrUpdated,
    ['tenant-a-read-only-user', 'tenant-b-read-only-user'],
    'tenantUsersCreatedOrUpdated',
  );
  requireEqual(
    result.webBootstrap?.nextAuthUrl,
    'https://hub.veyviz.com',
    'webBootstrap.nextAuthUrl',
  );
  requireEqual(
    result.webBootstrap?.keycloakPublicBaseUrl,
    'https://hub.veyviz.com/keycloak',
    'webBootstrap.keycloakPublicBaseUrl',
  );
  requireEqual(
    result.phase8J8K8LExecution?.readyFor8J8K8LExecution,
    false,
    'readyFor8J8K8LExecution',
  );
  requireEqual(
    result.phase8J8K8LExecution?.executionStatus,
    'blocked',
    'phase8J8K8LExecution.executionStatus',
  );
  if (
    !String(result.phase8J8K8LExecution?.exactBlocker ?? '').includes(
      'DNS for hub.veyviz.com still resolves',
    )
  ) {
    errors.push('phase8J8K8LExecution.exactBlocker must name the DNS blocker.');
  }
  requireEqual(
    result.phase8J8K8LExecution?.tenantAReadOnlyStorageStateCreated,
    false,
    'tenantAReadOnlyStorageStateCreated',
  );
  requireEqual(
    result.phase8J8K8LExecution?.tenantBReadOnlyStorageStateCreated,
    false,
    'tenantBReadOnlyStorageStateCreated',
  );
  requireExactArray(
    result.phase8J8K8LExecution?.commandsRun,
    [],
    'phase8J8K8LExecution.commandsRun',
  );
  requireEqual(result.forbiddenMutationStatus?.authBypassAdded, false, 'authBypassAdded');
  requireEqual(result.forbiddenMutationStatus?.authDisabled, false, 'authDisabled');
  requireEqual(result.forbiddenMutationStatus?.tenantShortcutAdded, false, 'tenantShortcutAdded');
  requireEqual(result.forbiddenMutationStatus?.appSourceChanged, false, 'appSourceChanged');
  requireEqual(
    result.forbiddenMutationStatus?.secretManifestCommitted,
    false,
    'secretManifestCommitted',
  );
  requireEqual(
    result.forbiddenMutationStatus?.storageStatesCommitted,
    false,
    'storageStatesCommitted',
  );
  requireExactArray(result.validationCommands, REQUIRED_VALIDATION_COMMANDS, 'validationCommands');
}

for (const fragment of [
  'Phase 8JK-Z App Veyviz Auth Bootstrap',
  'readyFor8J8K8LExecution=false',
  'DNS_ACTION_REQUIRED:',
  'A hub.veyviz.com -> 8.233.159.30',
  'ManagedCertificate/app-veyviz-com',
  '8J/8K/8L were not executed.',
  'Rollback',
]) {
  requireFragment(reportSource, fragment, REPORT_PATH);
}

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length > 0) {
  console.error('Phase 8JK-Z hub.veyviz.com auth bootstrap check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 8JK-Z hub.veyviz.com auth bootstrap check passed.');
