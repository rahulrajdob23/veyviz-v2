#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-6c-minimal-observability-execution.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-6c-minimal-observability-execution.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '6C',
  objective: 'minimal-tenant-safe-opentelemetry-for-reports-qa',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  liveMutationPerformed: true,
  mutationScope: 'qa-reports-service-observability-only',
  serviceInstrumented: 'reports',
  deploymentPatched: 'reports-service',
  otherServicesTouched: false,
  observabilityImplemented: true,
  minimalReportsObservabilityModuleAdded: true,
  otelSdkAdded: false,
  collectorAdded: false,
  exporterAdded: false,
  sidecarAdded: false,
  agentAdded: false,
  runtimeInstrumentationChanged: true,
  tenantSafeTraceRulesDefined: true,
  tenantSafeLogRulesDefined: true,
  metricRulesDefined: true,
  redactionRulesDefined: true,
  rawLogsCommitted: false,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  secretValuesPersistedInRepo: false,
  tenantPayloadsLogged: false,
  tenantDataQueried: false,
  tenantDataMoved: false,
  tenantAuthorizationChanged: false,
  tenantSemanticsChanged: false,
  multiTenancyEnforced: true,
  imageBuilt: true,
  imagePushed: true,
  imagePinnedByDigest: true,
  reportsRolloutReady: true,
  reportsReadyReplicas: 1,
  reportsUpdatedReplicas: 1,
  reportsAvailableReplicas: 1,
  reportsServiceType: 'ClusterIP',
  reportsExternalIpPresent: false,
  publicIngressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  dnsOrTlsChanged: false,
  otelEndpointConfigured: false,
  tenantSafeStartupTelemetryObserved: true,
  secretLookingRuntimeLogFindings: 0,
  serviceSourceChanged: true,
  reportsServiceSourceChangedOnly: true,
  deploymentChanged: true,
  deploymentManifestChanged: false,
  productionConfigChanged: false,
  externalContractsChanged: false,
  dbMigrationPerformed: false,
  dbSeedPerformed: false,
  dbDeletePerformed: false,
  dbUserCreated: false,
  iamChanged: false,
  secretCreatedOrChanged: false,
  natsImplemented: false,
  serviceMeshAdded: false,
  cqrsOrSagaImplemented: false,
  globalObservabilityImplemented: false,
  rollbackPerformed: false,
};

const REQUIRED_ARRAYS = {
  servicesTouched: ['reports-service'],
  deploymentsTouched: ['reports-service'],
  namespacesTouched: ['veyviz-qa'],
};

const REQUIRED_ENV_METADATA = {
  REPORTS_OBSERVABILITY_ENABLED: 'true',
  REPORTS_OTEL_ENABLED: 'true',
  REPORTS_OTEL_SERVICE_NAME: 'reports-service',
  REPORTS_OBSERVABILITY_BACKEND: 'google-cloud-observability-qa-baseline',
  REPORTS_OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf',
  REPORTS_OBSERVABILITY_TENANT_SAFE: 'true',
  REPORTS_OBSERVABILITY_REDACTION_RULES: 'phase-6c-tenant-safe-v1',
};

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 6C',
  'Objective',
  'Runtime Scope',
  'Implementation',
  'QA Rollout Evidence',
  'Live Observability Metadata',
  'Runtime Telemetry Evidence',
  'TCP Health Evidence',
  'Tenant-Safe Rules',
  'Metric Rules',
  'Redaction Rules',
  'External Contract Boundary',
  'What Was Not Changed',
  'Rollback Note',
  'Audit Criteria',
  'reports-service',
  'google-cloud-observability-qa-baseline',
  'phase-6c-tenant-safe-v1',
];

const REQUIRED_SOURCE_FRAGMENTS = [
  'ReportsObservabilityModule',
  'REPORTS_OBSERVABILITY_ENABLED',
  'REPORTS_OTEL_ENABLED',
  'createReportsObservabilityStartupSummary',
  'endpointConfigured',
  'tenant.safe_label',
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

const PROTECTED_PATHS = [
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

const PROTECTED_PRODUCTION_MARKERS = [
  'REPORTS_DATABASE_CONFIG_OPT_IN',
  'reports-db-opt-in',
  'REPORTS_OBSERVABILITY_ENABLED',
  'REPORTS_OTEL_ENABLED',
  'REPORTS_OTEL_EXPORTER_OTLP_PROTOCOL',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 6C file: ${filePath}`);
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

function requireExactArray(result, key, expectedValues) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  if (JSON.stringify(actual) !== JSON.stringify(expectedValues)) {
    errors.push(`${key} must be exactly ${expectedValues.join(' | ')}.`);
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
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === '.next' ||
      entry.name === 'coverage'
    ) {
      continue;
    }
    const child = join(path, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFiles(child));
    } else if (entry.isFile()) {
      files.push(child);
    }
  }
  return files;
}

function scanProtectedProductionPaths() {
  for (const protectedPath of PROTECTED_PATHS) {
    for (const filePath of listFiles(join(PROTECTED_ROOT, protectedPath))) {
      const source = readFileSync(filePath, 'utf8');
      scanForbiddenFragments(filePath, source, PROTECTED_PRODUCTION_MARKERS);
    }
  }
}

function requireNestedValues(result) {
  const metadata = result?.observabilityEnvMetadataLive;
  for (const [key, expected] of Object.entries(REQUIRED_ENV_METADATA)) {
    if (metadata?.[key] !== expected) {
      errors.push(`observabilityEnvMetadataLive.${key} must be ${expected}.`);
    }
  }

  const summary = result?.tenantSafeStartupTelemetrySummary;
  if (summary?.phase !== '6C') errors.push('tenantSafeStartupTelemetrySummary.phase must be 6C.');
  if (summary?.serviceName !== 'reports-service') {
    errors.push('tenantSafeStartupTelemetrySummary.serviceName must be reports-service.');
  }
  if (summary?.enabled !== true)
    errors.push('tenantSafeStartupTelemetrySummary.enabled must be true.');
  if (summary?.tenantSafe !== true) {
    errors.push('tenantSafeStartupTelemetrySummary.tenantSafe must be true.');
  }
  if (summary?.endpointConfigured !== false) {
    errors.push('tenantSafeStartupTelemetrySummary.endpointConfigured must be false.');
  }
  requireExactArray(
    { tenantSafeAttributes: summary?.tenantSafeAttributes },
    'tenantSafeAttributes',
    [
      'service.name',
      'service.namespace',
      'deployment.environment',
      'phase.id',
      'tenant.safe_label',
    ],
  );

  const health = result?.reportsTcpHealth;
  if (health?.liveStatus !== 'pass') errors.push('reportsTcpHealth.liveStatus must be pass.');
  if (health?.readyStatus !== 'pass') errors.push('reportsTcpHealth.readyStatus must be pass.');
  if (health?.deepStatus !== 'pass') errors.push('reportsTcpHealth.deepStatus must be pass.');
  if (health?.deepRequiredChecksPass !== true) {
    errors.push('reportsTcpHealth.deepRequiredChecksPass must be true.');
  }
  if (health?.tenantSafetyFalseFieldsPresent !== true) {
    errors.push('reportsTcpHealth.tenantSafetyFalseFieldsPresent must be true.');
  }
  if (health?.externalContractSafetyFalseFieldsPresent !== true) {
    errors.push('reportsTcpHealth.externalContractSafetyFalseFieldsPresent must be true.');
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);
const observabilitySource = readRequiredFile('services/reports/src/config/observability.module.ts');
const reportsImportSource = readRequiredFile(
  'services/reports/src/modules/shared-domain-imports.ts',
);

requireExactValues(result);
for (const [key, values] of Object.entries(REQUIRED_ARRAYS)) {
  requireExactArray(result, key, values);
}
requireNestedValues(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
requireFragments(
  'services/reports/src/config/observability.module.ts',
  observabilitySource,
  REQUIRED_SOURCE_FRAGMENTS,
);
if (!reportsImportSource.includes('ReportsObservabilityModule')) {
  errors.push('reports shared domain imports must include ReportsObservabilityModule.');
}
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 6C minimal observability execution check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 6C minimal observability execution check passed.');
