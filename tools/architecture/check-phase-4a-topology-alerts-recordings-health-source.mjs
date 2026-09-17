#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ARTIFACT_PATH =
  'artifacts/architecture/phase-4a-topology-alerts-recordings-health-result.json';
const REPORT_PATH = 'docs/architecture/phase-4a-topology-alerts-recordings-health-result.md';

const SERVICES = [
  {
    id: 'topology',
    className: 'TopologyHealthController',
    source: 'services/topology/src/health/topology-health.controller.ts',
    module: 'services/topology/src/modules/topology.module.ts',
    packageJson: 'services/topology/package.json',
    dockerfile: 'services/topology/Dockerfile',
    moduleControllerFragment: 'TopologyHealthController',
    readyFlag: 'topologyReadyChecksDatabaseConnection',
    deepReason: 'topology-deep-dependency-check-not-implemented',
  },
  {
    id: 'alerts',
    className: 'AlertsHealthController',
    source: 'services/alerts/src/health/alerts-health.controller.ts',
    module: 'services/alerts/src/modules/alerts-core.module.ts',
    packageJson: 'services/alerts/package.json',
    dockerfile: 'services/alerts/Dockerfile',
    moduleControllerFragment: 'AlertsHealthController',
    readyFlag: 'alertsReadyChecksDatabaseConnection',
    // Alerts graduated from the placeholder to real classified deep checks;
    // the reason code below is pinned by check-phase-10g-s-alerts-deep-health-live-proof.mjs too.
    deepReason: 'alerts-deep-warnings-classified',
  },
  {
    id: 'recordings',
    className: 'RecordingsHealthController',
    source: 'services/recordings/src/health/recordings-health.controller.ts',
    module: 'services/recordings/src/modules/recordings.module.ts',
    packageJson: 'services/recordings/package.json',
    dockerfile: 'services/recordings/Dockerfile',
    moduleControllerFragment: 'RecordingsHealthController',
    readyFlag: 'recordingsReadyChecksDatabaseConnection',
    deepReason: 'recordings-deep-dependency-check-not-implemented',
  },
];

const REQUIRED_VALUES = {
  phase: '4A-D',
  objective: 'topology-alerts-recordings-runtime-health-readiness',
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
  healthResponseContractUsed: true,
  tenantSafetyRequired: true,
  tenantDataExposed: false,
  tenantAuthorizationBypassed: false,
  crossTenantVisibilityClaimed: false,
  externalContractSafetyRequired: true,
  externalContractsChangedByHealth: false,
  secretsExposedByHealth: false,
  topologyReadyChecksDatabaseConnection: true,
  alertsReadyChecksDatabaseConnection: true,
  recordingsReadyChecksDatabaseConnection: true,
  healthChecksQueryTenantData: false,
};

const REQUIRED_COMMANDS = ['health.live', 'health.ready', 'health.deep'];
const REQUIRED_HEALTH_FRAGMENTS = [
  '@veyviz/contracts',
  '@InjectConnection()',
  'HealthResponse',
  'HEALTH_SCHEMA_VERSION',
  '@MessagePattern({ cmd: HEALTH_LIVE_COMMAND })',
  '@MessagePattern({ cmd: HEALTH_READY_COMMAND })',
  '@MessagePattern({ cmd: HEALTH_DEEP_COMMAND })',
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
  'readyState',
  'mongoose-not-connected',
  'metadata-only',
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
  '.find(',
  '.findOne(',
  '.aggregate(',
  '.create(',
  '.delete',
  '.update',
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
    errors.push(`Missing required Phase 4A-D file: ${filePath}`);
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

const result = readJson(ARTIFACT_PATH);
const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);

requireExactValues(result);
requireArrayIncludes(
  result,
  'servicesImplemented',
  SERVICES.map((service) => service.id),
);
requireArrayIncludes(result, 'tcpHealthCommandsImplemented', REQUIRED_COMMANDS);

for (const service of SERVICES) {
  const source = readRequiredFile(service.source);
  const moduleSource = readRequiredFile(service.module);
  const packageSource = readRequiredFile(service.packageJson);
  const dockerfileSource = readRequiredFile(service.dockerfile);

  requireFragments(service.source, source, [
    service.className,
    `serviceId: '${service.id}'`,
    service.deepReason,
    ...REQUIRED_HEALTH_FRAGMENTS,
  ]);
  requireFragments(service.module, moduleSource, [service.moduleControllerFragment]);
  requireFragments(service.packageJson, packageSource, ['"@veyviz/contracts": "workspace:*"']);
  requireFragments(service.dockerfile, dockerfileSource, [
    'COPY libs/contracts/package.json libs/contracts/package.json',
    '--filter @veyviz/contracts...',
    'COPY libs/contracts ./libs/contracts',
    'pnpm --filter @veyviz/contracts build',
  ]);
  scanForbiddenFragments(service.source, source, FORBIDDEN_TENANT_READ_FRAGMENTS);
  scanForbiddenFragments(service.source, source, SECRET_LOOKING_FRAGMENTS);
}

for (const [filePath, source] of [
  [ARTIFACT_PATH, artifactSource],
  [REPORT_PATH, reportSource],
]) {
  scanForbiddenFragments(filePath, source, SECRET_LOOKING_FRAGMENTS);
}
scanProtectedProductionPaths();

for (const fragment of [
  'Phase 4A-D',
  'Runtime Source Boundary',
  'Per-Service Health Behavior',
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
  console.error('Phase 4A-D topology/alerts/recordings health source check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 4A-D topology/alerts/recordings health source check PASSED');
console.log(`- phase: ${result.phase}`);
console.log(`- objective: ${result.objective}`);
console.log(`- services implemented: ${result.servicesImplemented.join(', ')}`);
console.log(`- TCP health commands: ${result.tcpHealthCommandsImplemented.join(', ')}`);
console.log('- deployment/probe/live mutation: false');
