#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-9h-public-api-ingress-routing.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-9h-public-api-ingress-routing.md';

const errors = [];

const requiredReportFragments = [
  'Phase 9H',
  'Public API Ingress Routing',
  '`/api/auth` | `web:3000`',
  '`/api`',
  '`api-gateway:3001`',
  '`/api/alert-types` no longer returns the web app HTML 404/redirect path',
  'No auth bypass, tenant shortcut, secret printing, storage-state commit',
  'productionReady=false',
];

const forbiddenFragments = [
  '"authDisabled": true',
  '"tenantSemanticShortcutAdded": true',
  '"secretValuesPrinted": true',
  '"productionReady": true',
  'BEGIN PRIVATE KEY',
  '.eyJ',
  'Bearer ',
  'password=',
  'token=',
  'client_secret',
  'mongodb://',
  'redis://',
  'Set-Cookie',
];

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required file: ${filePath}`);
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

function exact(value, expected, path) {
  if (value !== expected) {
    errors.push(`${path} must be ${JSON.stringify(expected)}.`);
  }
}

function nonEmptyString(value, path) {
  if (typeof value !== 'string' || value.trim() === '') {
    errors.push(`${path} must be a non-empty string.`);
  }
}

function includesAll(source, filePath, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) {
      errors.push(`${filePath} must include: ${fragment}`);
    }
  }
}

function scanForbidden(source, filePath) {
  for (const fragment of forbiddenFragments) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

function validation(artifact, key) {
  exact(artifact?.validations?.[key]?.passed, true, `validations.${key}.passed`);
  nonEmptyString(artifact?.validations?.[key]?.command, `validations.${key}.command`);
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const artifact = readJson(ARTIFACT_PATH);

if (artifact) {
  exact(artifact.phase, '9H', 'phase');
  exact(artifact.objective, 'public-api-ingress-routing-to-api-gateway', 'objective');
  exact(artifact.liveMutationPerformed, true, 'liveMutationPerformed');
  exact(artifact.domain, 'hub.veyviz.com', 'domain');
  exact(artifact.namespace, 'veyviz-qa', 'namespace');
  exact(artifact.ingressName, 'app-veyviz-com', 'ingressName');
  exact(artifact.apiGatewayPublicRouteConfigured, true, 'apiGatewayPublicRouteConfigured');
  exact(artifact.nextAuthRoutePreserved, true, 'nextAuthRoutePreserved');
  exact(artifact.keycloakRoutePreserved, true, 'keycloakRoutePreserved');
  exact(artifact.webRoutePreserved, true, 'webRoutePreserved');
  exact(artifact.alertTypesPublicRouteNoLongerWeb404, true, 'alertTypesPublicRouteNoLongerWeb404');
  exact(artifact.alertTypesPublicRouteStatus, '401', 'alertTypesPublicRouteStatus');
  exact(artifact.authDisabled, false, 'authDisabled');
  exact(artifact.tenantSemanticShortcutAdded, false, 'tenantSemanticShortcutAdded');
  exact(artifact.secretValuesPrinted, false, 'secretValuesPrinted');
  exact(artifact.productionReady, false, 'productionReady');

  const paths = artifact.pathRouting ?? [];
  for (const expected of [
    '/keycloak -> keycloak:8080',
    '/auth -> keycloak:8080',
    '/api/auth -> web:3000',
    '/api -> api-gateway:3001',
    '/ -> web:3000',
  ]) {
    if (!paths.includes(expected)) errors.push(`pathRouting must include ${expected}`);
  }

  exact(artifact.liveChecks?.webLogin?.statusCode, 200, 'liveChecks.webLogin.statusCode');
  exact(artifact.liveChecks?.webLogin?.service, 'web', 'liveChecks.webLogin.service');
  exact(
    artifact.liveChecks?.nextAuthProviders?.statusCode,
    200,
    'liveChecks.nextAuthProviders.statusCode',
  );
  exact(
    artifact.liveChecks?.nextAuthProviders?.service,
    'web',
    'liveChecks.nextAuthProviders.service',
  );
  exact(
    artifact.liveChecks?.nextAuthProviders?.provider,
    'keycloak',
    'liveChecks.nextAuthProviders.provider',
  );
  exact(artifact.liveChecks?.keycloak?.statusCode, 303, 'liveChecks.keycloak.statusCode');
  exact(artifact.liveChecks?.keycloak?.service, 'keycloak', 'liveChecks.keycloak.service');
  exact(
    artifact.liveChecks?.alertTypesUnauthenticated?.statusCode,
    401,
    'liveChecks.alertTypesUnauthenticated.statusCode',
  );
  exact(
    artifact.liveChecks?.alertTypesUnauthenticated?.service,
    'api-gateway',
    'liveChecks.alertTypesUnauthenticated.service',
  );
  exact(
    artifact.liveChecks?.alertTypesUnauthenticated?.contentType,
    'application/problem+json',
    'liveChecks.alertTypesUnauthenticated.contentType',
  );
  exact(
    artifact.liveChecks?.alertTypesUnauthenticated?.problemInstance,
    '/api/alert-types',
    'liveChecks.alertTypesUnauthenticated.problemInstance',
  );
  exact(
    artifact.liveChecks?.apiGatewayBackendHealth?.status,
    'HEALTHY',
    'liveChecks.apiGatewayBackendHealth.status',
  );
  nonEmptyString(
    artifact.liveChecks?.apiGatewayBackendHealth?.backend,
    'liveChecks.apiGatewayBackendHealth.backend',
  );

  for (const expected of [
    '/keycloak -> keycloak:8080',
    '/auth -> keycloak:8080',
    '/ -> web:3000',
  ]) {
    if (!artifact.previousIngressPathSet?.includes(expected)) {
      errors.push(`previousIngressPathSet must include ${expected}`);
    }
  }

  for (const key of [
    'phase9hCheckerTest',
    'phase9hChecker',
    'contractsCheck',
    'contractsTest',
    'secretHygiene',
    'diffCheck',
    'cachedDiffCheck',
  ]) {
    validation(artifact, key);
  }
}

includesAll(reportSource, REPORT_PATH, requiredReportFragments);
scanForbidden(artifactSource, ARTIFACT_PATH);
scanForbidden(reportSource, REPORT_PATH);

if (errors.length > 0) {
  console.error('Phase 9H public API ingress routing check FAILED');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 9H public API ingress routing check passed.');
