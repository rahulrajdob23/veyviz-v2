#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-6f-api-gateway-observability-rollout.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-6f-api-gateway-observability-rollout.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '6F',
  objective: 'qa-api-gateway-observability-minimal-rollout',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  liveMutationPerformed: true,
  mutationScope: 'qa-api-gateway-observability-metadata-only',
  deploymentPatched: 'api-gateway',
  otherServicesTouched: false,
  patchType: 'deployment-pod-template-annotations-only',
  podTemplateAnnotationsPatched: true,
  envPatched: false,
  imageChanged: false,
  imageBuiltOrPushed: false,
  imagePinnedByDigest: true,
  apiGatewayImageDigest: 'sha256:ceb87e3e762288db8047f316fdb4b7b1fa0842485125618bc7f74d5ebeebe0c8',
  rolloutReady: true,
  readyReplicas: 1,
  updatedReplicas: 1,
  availableReplicas: 1,
  serviceType: 'ClusterIP',
  externalIpPresent: false,
  ingressObserved: false,
  publicIngressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  dnsOrTlsChanged: false,
  observabilityImplemented: true,
  implementationKind: 'pod-template-metadata-only-no-runtime-instrumentation',
  newInstrumentationAdded: false,
  otelSdkAdded: false,
  collectorAdded: false,
  exporterAdded: false,
  sidecarAdded: false,
  agentAdded: false,
  runtimeInstrumentationChanged: false,
  serviceSourceChanged: false,
  deploymentManifestChanged: false,
  productionConfigChanged: false,
  tenantSemanticsChanged: false,
  tenantAuthorizationChanged: false,
  externalContractsChanged: false,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  secretValuesPersistedInRepo: false,
  rawLogsCommitted: false,
  tenantPayloadsLogged: false,
  tenantDataQueried: false,
  tenantDataMoved: false,
  multiTenancyEnforced: true,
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
  servicesTouched: ['api-gateway'],
  deploymentsTouched: ['api-gateway'],
  namespacesTouched: ['veyviz-qa'],
};

const REQUIRED_ANNOTATIONS = {
  'observability.veyviz.com/phase': '6F',
  'observability.veyviz.com/enabled': 'true',
  'observability.veyviz.com/otel-enabled': 'true',
  'observability.veyviz.com/service-name': 'api-gateway',
  'observability.veyviz.com/backend': 'google-cloud-observability-qa-baseline',
  'observability.veyviz.com/otlp-protocol': 'http/protobuf',
  'observability.veyviz.com/tenant-safe': 'true',
  'observability.veyviz.com/redaction-rules': 'phase-6f-tenant-safe-v1',
  'observability.veyviz.com/endpoint-configured': 'false',
  'observability.veyviz.com/scope': 'metadata-only-no-sdk-no-collector',
};

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 6F',
  'Objective',
  'Runtime Scope',
  'Implementation',
  'QA Rollout Evidence',
  'Live Observability Metadata',
  'Runtime Telemetry Evidence',
  'HTTP Health Evidence',
  'Tenant Safety',
  'External Contract Boundary',
  'What Was Not Changed',
  'Rollback Note',
  'Audit Criteria',
  'api-gateway',
  'google-cloud-observability-qa-baseline',
  'phase-6f-tenant-safe-v1',
  'metadata-only-no-sdk-no-collector',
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
  'API_GATEWAY_OBSERVABILITY_ENABLED',
  'API_GATEWAY_OTEL_ENABLED',
  'API_GATEWAY_OTEL_EXPORTER_OTLP_PROTOCOL',
  'REPORTS_OBSERVABILITY_ENABLED',
  'REPORTS_OTEL_ENABLED',
  'REPORTS_DATABASE_CONFIG_OPT_IN',
  'reports-db-opt-in',
];

const FORBIDDEN_SOURCE_PATHS = ['services', 'apps', 'libs', 'deploy'];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 6F file: ${filePath}`);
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
  const annotations = result?.observabilityAnnotationMetadataLive;
  for (const [key, expected] of Object.entries(REQUIRED_ANNOTATIONS)) {
    if (annotations?.[key] !== expected) {
      errors.push(`observabilityAnnotationMetadataLive.${key} must be ${expected}.`);
    }
  }

  const health = result?.apiGatewayHttpHealth;
  if (health?.liveStatus !== 'pass') errors.push('apiGatewayHttpHealth.liveStatus must be pass.');
  if (health?.readyStatus !== 'pass') {
    errors.push('apiGatewayHttpHealth.readyStatus must be pass.');
  }
  if (health?.deepStatus !== 'warn') {
    errors.push('apiGatewayHttpHealth.deepStatus must be warn for the known optional check.');
  }
  if (health?.deepHttpStatus !== 200) {
    errors.push('apiGatewayHttpHealth.deepHttpStatus must be 200.');
  }
  if (health?.deepRequiredChecksPass !== true) {
    errors.push('apiGatewayHttpHealth.deepRequiredChecksPass must be true.');
  }
  if (health?.deepOptionalWarningReason !== 'reports-deep-check-not-implemented') {
    errors.push(
      'apiGatewayHttpHealth.deepOptionalWarningReason must be reports-deep-check-not-implemented.',
    );
  }
  if (health?.tenantSafetyFalseFieldsPresent !== true) {
    errors.push('apiGatewayHttpHealth.tenantSafetyFalseFieldsPresent must be true.');
  }
  if (health?.externalContractSafetyFalseFieldsPresent !== true) {
    errors.push('apiGatewayHttpHealth.externalContractSafetyFalseFieldsPresent must be true.');
  }

  const logs = result?.runtimeLogEvidence;
  if (logs?.apiGatewayLogTailInspectedLines !== 41) {
    errors.push('runtimeLogEvidence.apiGatewayLogTailInspectedLines must be 41.');
  }
  if (logs?.secretLookingRuntimeLogFindings !== 0) {
    errors.push('runtimeLogEvidence.secretLookingRuntimeLogFindings must be 0.');
  }
  if (logs?.rawLogsPersisted !== false) {
    errors.push('runtimeLogEvidence.rawLogsPersisted must be false.');
  }
}

function scanForbiddenSourceMarkers() {
  const forbiddenMarkers = [
    'API_GATEWAY_OBSERVABILITY_ENABLED',
    'API_GATEWAY_OTEL_ENABLED',
    'API_GATEWAY_OTEL_EXPORTER_OTLP_PROTOCOL',
    'ApiGatewayObservabilityModule',
  ];
  for (const sourcePath of FORBIDDEN_SOURCE_PATHS) {
    for (const filePath of listFiles(join(PROTECTED_ROOT, sourcePath))) {
      const source = readFileSync(filePath, 'utf8');
      scanForbiddenFragments(filePath, source, forbiddenMarkers);
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
for (const [key, values] of Object.entries(REQUIRED_ARRAYS)) {
  requireExactArray(result, key, values);
}
requireNestedValues(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();
scanForbiddenSourceMarkers();

if (errors.length) {
  console.error('Phase 6F API Gateway observability rollout check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 6F API Gateway observability rollout check passed.');
