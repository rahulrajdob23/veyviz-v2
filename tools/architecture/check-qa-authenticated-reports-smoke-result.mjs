#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const ARTIFACT_PATH = 'artifacts/architecture/qa-authenticated-reports-smoke-result.json';
const REPORT_PATH = 'docs/architecture/qa-authenticated-reports-smoke-result.md';

const REQUIRED_VALUES = {
  phase: '3K-W-STD',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  activeAccountObserved: 'quadbridgeltd@gmail.com',
  activeProjectObserved: 'veyviz-qa',
  runtimeMode: 'internal-clusterip-authenticated-smoke',
  qaSmokeJwksCreatedOrVerified: true,
  apiGatewayAuthEnvPatched: true,
  apiGatewayAuthEnvironmentPatched: true,
  keycloakAllowedTenantsUnset: true,
  iamAdminPermissionBypassEnabled: false,
  qaSmokePrincipalType: 'client',
  temporaryPrivateKeyDeletedLocally: true,
  temporaryPrivateKeyDeleted: true,
  temporaryJwtValuesDeletedLocally: true,
  tokensStoredInRepo: false,
  tokensPrinted: false,
  jwtValuesCommitted: false,
  privateKeyCommitted: false,
  clusterCredentialFileCommitted: false,
  ingressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  qaSmokeJwksRolloutReady: true,
  apiGatewayRolloutReady: true,
  reportsRolloutReady: true,
  publicHealthStatus: 200,
  missingTokenStatus: 401,
  validReportsSummaryStatus: 201,
  validReportsRecipientsStatus: 200,
  missingPermissionStatus: 403,
  tenantHostMismatchStatus: 403,
  serviceExposureStatus: 'ClusterIP only',
  ingressStatus: 'none',
  gatewayClientSends: 105,
  messagePatterns: 200,
  sharedMongoDefaults: 9,
  unsafeEnvFallbacks: 0,
  requiredExternalDocsMissing: 0,
  productionPathGrepMatched: false,
  secretJwtPrivateKeyGrepMatched: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  externalContractsChanged: false,
  tenantSemanticsChanged: false,
  natsOrServiceMeshAdded: false,
};

const REQUIRED_DEPLOYMENTS = ['qa-smoke-jwks', 'api-gateway', 'reports-service'];
const REQUIRED_SERVICES = ['qa-smoke-jwks', 'api-gateway', 'reports-service'];
const REQUIRED_CONFIGMAPS = ['qa-smoke-jwks'];
const REQUIRED_AUTH_ENV = [
  'KEYCLOAK_ISSUER',
  'KEYCLOAK_CLIENT_ID_API',
  'KEYCLOAK_JWKS_URL',
  'KEYCLOAK_BASE_URL',
  'TENANT_HOST_SUFFIX',
  'IAM_ADMIN_PERMISSION_BYPASS',
];
const REQUIRED_UNSET_AUTH_ENV = ['KEYCLOAK_ALLOWED_TENANTS'];
const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 3K-W-STD added QA-only internal authenticated smoke coverage for reports. It did not expose public ingress, change production config, change service source, or change external contracts.',
  'LegalAcceptanceGuard',
  'client-principal',
  'JWT validation',
  'tenant host enforcement',
  'KEYCLOAK_ALLOWED_TENANTS',
  'No token or private key was printed.',
  'Public health',
  'Missing bearer credential',
  'Valid reports summary',
  'Valid reports recipients',
  'Missing required permission',
  'Tenant A assertion with tenant B host',
  'No Ingress exists',
  'No LoadBalancer Service exists',
  'No NodePort Service exists',
  'No production config changed',
  'No service source changed',
  'No external contract changed',
  'Tenant authorization remains unchanged',
  'No NATS or service mesh was added',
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
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required QA authenticated smoke file: ${filePath}`);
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

function requireArrayIncludes(result, key, values) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  for (const value of values) {
    if (!actual.includes(value)) {
      errors.push(`${key} must include ${value}.`);
    }
  }
}

function requireServiceTypes(result) {
  for (const serviceName of REQUIRED_SERVICES) {
    if (result?.serviceTypes?.[serviceName] !== 'ClusterIP') {
      errors.push(`${serviceName} Service must be ClusterIP.`);
    }
  }
}

function scanSecretLookingFragments(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden secret-looking fragment: ${fragment}`);
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireArrayIncludes(result, 'deploymentsCreatedOrVerified', REQUIRED_DEPLOYMENTS);
requireArrayIncludes(result, 'servicesCreatedOrVerified', REQUIRED_SERVICES);
requireArrayIncludes(result, 'configMapsCreatedOrVerified', REQUIRED_CONFIGMAPS);
requireArrayIncludes(result, 'apiGatewayAuthEnvPatchScope', REQUIRED_AUTH_ENV);
requireArrayIncludes(result, 'apiGatewayAuthEnvUnset', REQUIRED_UNSET_AUTH_ENV);
requireServiceTypes(result);

if (result?.apiGatewayAuthEnvPatchScope?.includes('KEYCLOAK_ALLOWED_TENANTS')) {
  errors.push('KEYCLOAK_ALLOWED_TENANTS must not remain in patched auth env scope.');
}

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

scanSecretLookingFragments(ARTIFACT_PATH, artifactSource);
scanSecretLookingFragments(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('QA authenticated reports smoke check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA authenticated reports smoke check PASSED');
console.log(`- phase: ${result.phase}`);
console.log(`- project: ${result.projectId}`);
console.log(`- cluster: ${result.cluster}`);
console.log(`- namespace: ${result.namespace}`);
console.log(`- runtime mode: ${result.runtimeMode}`);
console.log(`- public health status: ${result.publicHealthStatus}`);
console.log(`- valid reports summary status: ${result.validReportsSummaryStatus}`);
console.log(`- valid recipients status: ${result.validReportsRecipientsStatus}`);
console.log('- service exposure: ClusterIP only');
console.log('- tenant negative status: passed');
