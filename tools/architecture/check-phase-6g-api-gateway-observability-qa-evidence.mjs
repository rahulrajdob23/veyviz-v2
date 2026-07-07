#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-6g-api-gateway-observability-qa-evidence.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-6g-api-gateway-observability-qa-evidence.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '6G',
  objective: 'validate-api-gateway-observability-evidence-in-qa',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  liveMutationPerformed: false,
  serviceValidated: 'api-gateway',
  deploymentValidated: 'api-gateway',
  readOnlyQaInspectionPerformed: true,
  apiGatewayReady: true,
  apiGatewayServiceType: 'ClusterIP',
  ingressObserved: false,
  observabilityImplementedPreviously: true,
  newInstrumentationAdded: false,
  otelSdkAddedByThisPhase: false,
  collectorAdded: false,
  exporterAdded: false,
  sidecarAdded: false,
  agentAdded: false,
  otelEndpointConfigured: false,
  rawLogsCommitted: false,
  rawLogsPersistedInArtifact: false,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  tenantPayloadsLogged: false,
  mongoUriObserved: false,
  redisUrlObserved: false,
  jwtObserved: false,
  bearerTokenObserved: false,
  privateKeyObserved: false,
  serviceClientMaterialObserved: false,
  mtlsMaterialObserved: false,
  tenantSafeMetadataAnnotationsObserved: true,
  otherServicesTouched: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  deploymentManifestChanged: false,
  tenantSemanticsChanged: false,
  tenantAuthorizationChanged: false,
  externalContractsChanged: false,
  publicIngressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  natsImplemented: false,
  serviceMeshAdded: false,
  cqrsOrSagaImplemented: false,
  globalObservabilityImplemented: false,
  observabilityExpansionApproved: false,
  natsDecisionUnlocked: false,
  cqrsSagaDecisionUnlocked: false,
};

const REQUIRED_ANNOTATION_FIELDS = [
  'observability.veyviz.com/phase',
  'observability.veyviz.com/enabled',
  'observability.veyviz.com/otel-enabled',
  'observability.veyviz.com/service-name',
  'observability.veyviz.com/backend',
  'observability.veyviz.com/otlp-protocol',
  'observability.veyviz.com/tenant-safe',
  'observability.veyviz.com/redaction-rules',
  'observability.veyviz.com/endpoint-configured',
  'observability.veyviz.com/scope',
];

const REQUIRED_SEQUENCE = [
  '6H decide whether reports+api-gateway evidence is enough to evaluate NATS',
  'NATS decision remains blocked until observability evidence is reviewed',
  'CQRS/Saga decision remains blocked until eventing and observability evidence exists',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 6G',
  'Objective',
  'Read-Only QA Validation Scope',
  'API Gateway Deployment Status',
  'API Gateway Service Exposure Status',
  'Observability Annotation Evidence',
  'Log Inspection Safety',
  'Forbidden Telemetry Field Evidence',
  'API Gateway Health Evidence',
  'Tenant Safety',
  'External Contract Safety',
  'What Was Not Changed',
  'Why Observability Expansion Remains Blocked',
  'Why NATS Remains Blocked',
  'Why CQRS/Sagas Remain Blocked',
  'Rollback Note',
  'Audit Criteria',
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
  'API_GATEWAY_OBSERVABILITY_ENABLED',
  'API_GATEWAY_OTEL_ENABLED',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 6G file: ${filePath}`);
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
  const health = result?.apiGatewayHttpHealth;
  if (health?.liveStatus !== 'pass') errors.push('apiGatewayHttpHealth.liveStatus must be pass.');
  if (health?.readyStatus !== 'pass') {
    errors.push('apiGatewayHttpHealth.readyStatus must be pass.');
  }
  if (health?.deepStatus !== 'warn') {
    errors.push('apiGatewayHttpHealth.deepStatus must be warn.');
  }
  if (health?.deepHttpStatus !== 200) {
    errors.push('apiGatewayHttpHealth.deepHttpStatus must be 200.');
  }
  if (health?.deepRequiredChecksPass !== true) {
    errors.push('apiGatewayHttpHealth.deepRequiredChecksPass must be true.');
  }
  if (health?.tenantSafetyFalseFieldsPresent !== true) {
    errors.push('apiGatewayHttpHealth.tenantSafetyFalseFieldsPresent must be true.');
  }
  if (health?.externalContractSafetyFalseFieldsPresent !== true) {
    errors.push('apiGatewayHttpHealth.externalContractSafetyFalseFieldsPresent must be true.');
  }

  const logs = result?.runtimeLogEvidence;
  if (logs?.apiGatewayLogTailInspectedLines !== 80) {
    errors.push('runtimeLogEvidence.apiGatewayLogTailInspectedLines must be 80.');
  }
  if (logs?.secretLookingRuntimeLogFindings !== 0) {
    errors.push('runtimeLogEvidence.secretLookingRuntimeLogFindings must be 0.');
  }
  if (logs?.rawLogsPersisted !== false) {
    errors.push('runtimeLogEvidence.rawLogsPersisted must be false.');
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireExactArray(result, 'tenantSafeMetadataAnnotationFields', REQUIRED_ANNOTATION_FIELDS);
requireExactArray(result, 'futureImplementationSequence', REQUIRED_SEQUENCE);
requireNestedValues(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 6G API Gateway observability QA evidence check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 6G API Gateway observability QA evidence check passed.');
