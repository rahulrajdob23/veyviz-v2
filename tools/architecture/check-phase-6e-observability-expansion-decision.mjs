#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-6e-observability-expansion-decision.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-6e-observability-expansion-decision.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '6E',
  objective: 'observability-expansion-decision-and-next-service-gate',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  liveMutationPerformed: false,
  decisionScope: 'observability-expansion-decision-only',
  reportsObservabilityEvidenceApproved: true,
  expandOneServiceApproved: true,
  nextServiceApproved: 'api-gateway',
  implementationPerformedByThisPhase: false,
  newInstrumentationAdded: false,
  otelSdkAdded: false,
  collectorAdded: false,
  exporterAdded: false,
  sidecarAdded: false,
  agentAdded: false,
  runtimeInstrumentationChanged: false,
  serviceSourceChanged: false,
  deploymentManifestChanged: false,
  imageBuiltOrPushed: false,
  productionConfigChanged: false,
  tenantSemanticsChanged: false,
  tenantAuthorizationChanged: false,
  externalContractsChanged: false,
  publicIngressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  rawLogsCommitted: false,
  tenantPayloadsLogged: false,
  natsDecisionUnlocked: false,
  cqrsSagaDecisionUnlocked: false,
  natsImplemented: false,
  cqrsOrSagaImplemented: false,
  serviceMeshAdded: false,
};

const REQUIRED_QA_INSPECTION_VALUES = {
  activeAccountMatched: true,
  projectMatched: true,
  contextMatched: true,
  namespaceActive: true,
  apiGatewayReadyReplicas: '1/1',
  reportsServiceReadyReplicas: '1/1',
  apiGatewayServiceType: 'ClusterIP',
  reportsServiceType: 'ClusterIP',
  ingressObserved: false,
  apiGatewayLogTailInspectedLines: 20,
  reportsLogTailInspectedLines: 20,
  secretLookingLogFindings: 0,
  rawLogsPersisted: false,
};

const REQUIRED_APPROVED_SERVICES = ['reports', 'api-gateway'];

const REQUIRED_BLOCKED_SERVICES = [
  'topology',
  'alerts',
  'recordings',
  'analytics',
  'watchlist',
  'forensics',
  'lpr',
  'operations-ledger',
  'device-identity',
  'runtime-config',
  'legal',
  'policy-audit',
];

const REQUIRED_FUTURE_ENV_NAMES = [
  'API_GATEWAY_OBSERVABILITY_ENABLED',
  'API_GATEWAY_OTEL_ENABLED',
  'API_GATEWAY_OTEL_SERVICE_NAME',
  'API_GATEWAY_OBSERVABILITY_BACKEND',
  'API_GATEWAY_OTEL_EXPORTER_OTLP_PROTOCOL',
  'API_GATEWAY_OBSERVABILITY_TENANT_SAFE',
  'API_GATEWAY_OBSERVABILITY_REDACTION_RULES',
];

const REQUIRED_SEQUENCE = [
  '6F implement minimal tenant-safe observability for api-gateway only',
  '6G validate api-gateway observability evidence in QA',
  '6H decide whether reports+api-gateway evidence is enough to evaluate NATS',
  'CQRS/Saga decision remains blocked until eventing and observability evidence exists',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 6E',
  'Objective',
  'Decision Summary',
  'Why API Gateway Is Next',
  'Why Only One Service Is Approved',
  'Reports Evidence Summary',
  'Blocked Services',
  'Tenant Safety',
  'External Contract Safety',
  'NATS Remains Blocked',
  'CQRS/Sagas Remain Blocked',
  'What Was Not Changed',
  'Future Implementation Sequence',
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
  'REPORTS_OBSERVABILITY_ENABLED',
  'REPORTS_OTEL_ENABLED',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 6E file: ${filePath}`);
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

function requireExactValues(result, expectedValues, prefix = '') {
  if (!result) return;
  for (const [key, expected] of Object.entries(expectedValues)) {
    if (result[key] !== expected) {
      errors.push(`${prefix}${key} must be ${JSON.stringify(expected)}.`);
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

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result, REQUIRED_VALUES);
requireExactValues(
  result?.readOnlyQaInspection,
  REQUIRED_QA_INSPECTION_VALUES,
  'readOnlyQaInspection.',
);
requireExactArray(result, 'servicesApprovedForObservability', REQUIRED_APPROVED_SERVICES);
requireExactArray(result, 'servicesBlockedForObservability', REQUIRED_BLOCKED_SERVICES);
requireExactArray(result, 'approvedFutureEnvNames', REQUIRED_FUTURE_ENV_NAMES);
requireExactArray(result, 'futureImplementationSequence', REQUIRED_SEQUENCE);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 6E observability expansion decision check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 6E observability expansion decision check passed.');
