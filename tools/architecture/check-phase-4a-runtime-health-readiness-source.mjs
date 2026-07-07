#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ARTIFACT_PATH = 'artifacts/architecture/phase-4a-runtime-health-readiness-result.json';
const REPORT_PATH = 'docs/architecture/phase-4a-runtime-health-readiness-result.md';
const REPORTS_HEALTH_SOURCE = 'services/reports/src/health/reports-health.controller.ts';
const API_GATEWAY_HEALTH_SOURCE = 'services/api-gateway/src/health/gateway-health.controller.ts';
const API_GATEWAY_HEALTH_MODULE = 'services/api-gateway/src/health/gateway-health.module.ts';
const REPORTS_MODULE = 'services/reports/src/modules/reports.module.ts';
const API_GATEWAY_APP_MODULE = 'services/api-gateway/src/app.module.ts';
const OIDC_GUARD = 'services/api-gateway/src/auth/oidc.guard.ts';
const LEGAL_GUARD = 'services/api-gateway/src/auth/legal-acceptance.guard.ts';
const API_COMPAT_HEALTH = 'services/api-gateway/src/api/health/health.controller.ts';
const REPORTS_PACKAGE = 'services/reports/package.json';
const API_GATEWAY_PACKAGE = 'services/api-gateway/package.json';
const REPORTS_DOCKERFILE = 'services/reports/Dockerfile';

const REQUIRED_VALUES = {
  phase: '4A-C',
  objective: 'reports-and-api-gateway-runtime-health-readiness-first',
  runtimeBehaviorChanged: true,
  serviceSourceChanged: true,
  runtimeSourceOnly: true,
  deploymentChanged: false,
  kubernetesProbeChanged: false,
  liveMutationPerformed: false,
  productionConfigChanged: false,
  tenantSemanticsChanged: false,
  externalContractsChanged: false,
  tenantAuthMiddlewareChanged: false,
  natsOrServiceMeshAdded: false,
  apiHealthCompatibilityPreserved: true,
  apiGatewayBackwardCompatibleHealthPreserved: true,
  publicHealthAllowlistExact: true,
  apiGatewayPublicPathAllowlistChanged: true,
  healthResponseContractUsed: true,
  tenantSafetyRequired: true,
  tenantDataExposed: false,
  tenantAuthorizationBypassed: false,
  crossTenantVisibilityClaimed: false,
  externalContractSafetyRequired: true,
  externalContractsChangedByHealth: false,
  secretsExposedByHealth: false,
  reportsReadyChecksMongooseConnection: true,
  reportsDeepChecksReportsDbOptInMetadata: true,
  apiGatewayReadyChecksRuntimeConfig: true,
  apiGatewayDeepReportsDependencyClaimedReady: false,
};

const REQUIRED_SERVICES = ['reports', 'api-gateway'];
const REQUIRED_TCP_COMMANDS = ['health.live', 'health.ready', 'health.deep'];
const REQUIRED_HTTP_PATHS = ['/health/live', '/health/ready', '/health/deep'];
const REQUIRED_HEALTH_RESPONSE_FRAGMENTS = [
  'HealthResponse',
  'HEALTH_SCHEMA_VERSION',
  'tenantSafety',
  'externalContractSafety',
  'tenantDataExposed: false',
  'tenantAuthorizationBypassed: false',
  'crossTenantVisibilityClaimed: false',
  'externalContractsChanged: false',
  'serviceClientSecretsExposed: false',
  'redisCredentialsExposed: false',
  'mtlsMaterialExposed: false',
  'internalTokensExposed: false',
];
const FORBIDDEN_TENANT_READ_FRAGMENTS = [
  'tenantId',
  'tenant_id',
  'Tenant(',
  'req.user',
  'request.user',
  'principalIds',
  'permissions',
  'roles',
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
const PROTECTED_PRODUCTION_PATHS = [
  '.env.vm.example',
  'docker-compose.vm.yml',
  'deploy/k8s/kustomization.yaml',
  'deploy/k8s/base',
  'deploy/k8s/argocd',
  'deploy/k8s/overlays/env',
  'deploy/k8s/overlays/platform-core',
  'deploy/k8s/overlays/cells',
  'deploy/k8s/overlays/tenants',
  'deploy/helm',
  'deploy/terraform',
];
const PRODUCTION_MARKERS = ['REPORTS_DATABASE_CONFIG_OPT_IN', 'reports-db-opt-in'];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 4A-C file: ${filePath}`);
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

function requireArrayIncludes(result, key, expectedValues) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  for (const expectedValue of expectedValues) {
    if (!actual.includes(expectedValue)) {
      errors.push(`${key} must include ${expectedValue}.`);
    }
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) {
      errors.push(`${filePath} must include: ${fragment}`);
    }
  }
}

function scanForbiddenFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

function listFiles(path) {
  if (!existsSync(path)) return [];
  const stat = statSync(path);
  if (stat.isFile()) return [path];
  if (!stat.isDirectory()) return [];
  const files = [];
  for (const entry of readdirSync(path)) {
    const child = join(path, entry);
    const childStat = statSync(child);
    if (childStat.isDirectory()) {
      files.push(...listFiles(child));
    } else if (childStat.isFile()) {
      files.push(child);
    }
  }
  return files;
}

function scanProtectedProductionPaths() {
  for (const protectedPath of PROTECTED_PRODUCTION_PATHS) {
    for (const filePath of listFiles(protectedPath)) {
      const source = readFileSync(filePath, 'utf8');
      scanForbiddenFragments(filePath, source, PRODUCTION_MARKERS);
    }
  }
}

function extractSetEntries(source, setName) {
  const match = source.match(new RegExp(`const ${setName} = new Set\\(\\[([\\s\\S]*?)\\]\\);`));
  if (!match) return [];
  return [...match[1].matchAll(/'([^']+)'/g)].map((entry) => entry[1]);
}

function requireExactHealthAllowlist(source, filePath, setName) {
  const entries = extractSetEntries(source, setName);
  for (const path of REQUIRED_HTTP_PATHS) {
    if (!entries.includes(path)) {
      errors.push(`${filePath} ${setName} must include ${path}.`);
    }
  }
  const unexpected = entries.filter(
    (entry) => entry.startsWith('/health') && !REQUIRED_HTTP_PATHS.includes(entry),
  );
  if (unexpected.length) {
    errors.push(`${filePath} ${setName} has unexpected /health entries: ${unexpected.join(', ')}`);
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const reportsHealthSource = readRequiredFile(REPORTS_HEALTH_SOURCE);
const apiGatewayHealthSource = readRequiredFile(API_GATEWAY_HEALTH_SOURCE);
const apiGatewayHealthModuleSource = readRequiredFile(API_GATEWAY_HEALTH_MODULE);
const reportsModuleSource = readRequiredFile(REPORTS_MODULE);
const apiGatewayAppModuleSource = readRequiredFile(API_GATEWAY_APP_MODULE);
const oidcGuardSource = readRequiredFile(OIDC_GUARD);
const legalGuardSource = readRequiredFile(LEGAL_GUARD);
const apiCompatHealthSource = readRequiredFile(API_COMPAT_HEALTH);
const reportsPackageSource = readRequiredFile(REPORTS_PACKAGE);
const apiGatewayPackageSource = readRequiredFile(API_GATEWAY_PACKAGE);
const reportsDockerfileSource = readRequiredFile(REPORTS_DOCKERFILE);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireArrayIncludes(result, 'servicesImplemented', REQUIRED_SERVICES);
requireArrayIncludes(result, 'reportsTcpHealthCommands', REQUIRED_TCP_COMMANDS);
requireArrayIncludes(result, 'reportsTcpHealthCommandsImplemented', REQUIRED_TCP_COMMANDS);
requireArrayIncludes(result, 'apiGatewayHttpHealthPaths', REQUIRED_HTTP_PATHS);
requireArrayIncludes(result, 'apiGatewayHttpHealthPathsImplemented', REQUIRED_HTTP_PATHS);
requireArrayIncludes(result, 'apiGatewayPublicPathAllowlistChangeScope', REQUIRED_HTTP_PATHS);

requireFragments(REPORTS_HEALTH_SOURCE, reportsHealthSource, [
  '@veyviz/contracts',
  '@InjectConnection()',
  'ReportsHealthController',
  '@MessagePattern({ cmd: HEALTH_LIVE_COMMAND })',
  '@MessagePattern({ cmd: HEALTH_READY_COMMAND })',
  '@MessagePattern({ cmd: HEALTH_DEEP_COMMAND })',
  "serviceId: 'reports'",
  'readyState',
  'mongoose-not-connected',
  'REPORTS_DATABASE_CONFIG',
  'OPT_IN',
  'reports-db-opt-in-config-missing',
  ...REQUIRED_HEALTH_RESPONSE_FRAGMENTS,
]);
requireFragments(API_GATEWAY_HEALTH_SOURCE, apiGatewayHealthSource, [
  '@veyviz/contracts',
  'GatewayHealthController',
  '@Get(HEALTH_LIVE_PATH)',
  '@Get(HEALTH_READY_PATH)',
  '@Get(HEALTH_DEEP_PATH)',
  "serviceId: 'api-gateway'",
  'CORS_ALLOWED_ORIGINS',
  'INTERNAL_SERVICE_TOKEN',
  'API_GATEWAY_ROUTE_GROUPS',
  'REPORTS_SERVICE_HOST',
  'REPORTS_HOST',
  'cors-allowed-origins-missing',
  'reports-downstream-config-missing',
  'reports-deep-check-not-implemented',
  ...REQUIRED_HEALTH_RESPONSE_FRAGMENTS,
]);
requireFragments(REPORTS_MODULE, reportsModuleSource, [
  'ReportsHealthController',
  'controllers: [ReportsDomainController, ReportsHealthController]',
]);
requireFragments(API_GATEWAY_HEALTH_MODULE, apiGatewayHealthModuleSource, [
  'GatewayHealthController',
  'controllers: [GatewayHealthController]',
]);
requireFragments(API_GATEWAY_APP_MODULE, apiGatewayAppModuleSource, ['GatewayHealthModule']);
requireFragments(API_COMPAT_HEALTH, apiCompatHealthSource, ["@Get('api/health')"]);
requireExactHealthAllowlist(oidcGuardSource, OIDC_GUARD, 'PUBLIC_PATHS');
requireExactHealthAllowlist(legalGuardSource, LEGAL_GUARD, 'ALLOWED_EXACT_PATHS');
requireFragments(REPORTS_PACKAGE, reportsPackageSource, ['"@veyviz/contracts": "workspace:*"']);
requireFragments(API_GATEWAY_PACKAGE, apiGatewayPackageSource, [
  '"@veyviz/contracts": "workspace:*"',
]);
requireFragments(REPORTS_DOCKERFILE, reportsDockerfileSource, [
  'COPY libs/contracts/package.json libs/contracts/package.json',
  '--filter @veyviz/contracts...',
  'COPY libs/contracts ./libs/contracts',
  'pnpm --filter @veyviz/contracts build',
]);

scanForbiddenFragments(REPORTS_HEALTH_SOURCE, reportsHealthSource, FORBIDDEN_TENANT_READ_FRAGMENTS);
scanForbiddenFragments(
  API_GATEWAY_HEALTH_SOURCE,
  apiGatewayHealthSource,
  FORBIDDEN_TENANT_READ_FRAGMENTS,
);
for (const [filePath, source] of [
  [ARTIFACT_PATH, artifactSource],
  [REPORT_PATH, reportSource],
  [REPORTS_HEALTH_SOURCE, reportsHealthSource],
  [API_GATEWAY_HEALTH_SOURCE, apiGatewayHealthSource],
]) {
  scanForbiddenFragments(filePath, source, SECRET_LOOKING_FRAGMENTS);
}
scanProtectedProductionPaths();

for (const fragment of [
  'Phase 4A-C',
  'Runtime Source Boundary',
  'Reports TCP Health Commands',
  'API Gateway HTTP Health Paths',
  '/api/health compatibility',
  'Public Health Allowlist Scope',
  'Tenant Safety Behavior',
  'External Contract Safety Behavior',
  'What Was Not Changed',
  'Deployment-Neutral Readiness',
  'Future Implementation Sequence',
  'Rollback Note',
  'Audit Criteria',
]) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

if (errors.length) {
  console.error('Phase 4A-C runtime health readiness source check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 4A-C runtime health readiness source check PASSED');
console.log(`- phase: ${result.phase}`);
console.log(`- objective: ${result.objective}`);
console.log(`- services implemented: ${result.servicesImplemented.join(', ')}`);
console.log(`- reports TCP health commands: ${result.reportsTcpHealthCommands.join(', ')}`);
console.log(`- api-gateway HTTP health paths: ${result.apiGatewayHttpHealthPaths.join(', ')}`);
console.log('- /api/health compatibility preserved: true');
console.log('- public health allowlist exact: true');
console.log('- deployment/probe/live mutation: false');
