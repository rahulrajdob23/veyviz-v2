#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-6h-nats-eventing-decision.json';
const REPORT_PATH = args.get('--report') ?? 'docs/architecture/phase-6h-nats-eventing-decision.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '6H',
  objective: 'decide-nats-eventing-gate-after-qa-observability-evidence',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  liveMutationPerformed: false,
  readOnlyQaInspectionPerformed: true,
  decisionScope: 'nats-eventing-decision-only',
  reportsObservabilityEvidenceApproved: true,
  apiGatewayObservabilityEvidenceApproved: true,
  reportsHealthAccepted: 'pass/pass/pass',
  apiGatewayHealthAccepted: 'pass/pass/warn-http-200-required-checks-pass',
  observabilityEvidenceSufficientForNatsEvaluation: true,
  natsEvaluationUnlocked: true,
  natsImplementationApproved: false,
  natsImplemented: false,
  eventingImplementationPerformed: false,
  jetstreamImplemented: false,
  natsRuntimeResourcesCreated: false,
  natsDeploymentManifestChanged: false,
  natsProductionConfigChanged: false,
  observabilityExpansionApproved: false,
  globalObservabilityImplemented: false,
  cqrsSagaDecisionUnlocked: false,
  cqrsOrSagaImplemented: false,
  serviceMeshAdded: false,
  publicIngressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  serviceSourceChanged: false,
  deploymentManifestChanged: false,
  productionConfigChanged: false,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  rawLogsCommitted: false,
  tenantPayloadsLogged: false,
  tenantSemanticsChanged: false,
  tenantAuthorizationChanged: false,
  externalContractsChanged: false,
  otherServicesTouched: false,
  nextPhaseRecommended: '6I NATS eventing architecture plan and non-runtime decision',
};

const REQUIRED_EVIDENCE = [
  'phase-6d-reports-observability-qa-evidence',
  'phase-6g-api-gateway-observability-qa-evidence',
];

const REQUIRED_SEQUENCE = [
  '6I create NATS eventing architecture plan without runtime mutation',
  '6J decide first eventing pilot boundary only after 6I approval',
  'NATS implementation remains blocked until explicit implementation approval',
  'CQRS/Saga decision remains blocked until eventing design and observability evidence are approved',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 6H',
  'Objective',
  'Read-Only QA Review Scope',
  'Reports Evidence Reviewed',
  'API Gateway Evidence Reviewed',
  'NATS Eventing Decision',
  'Why NATS Implementation Is Not Approved Yet',
  'Eventing Evaluation Boundary',
  'Observability Expansion Boundary',
  'CQRS/Sagas Remain Blocked',
  'Tenant Safety',
  'External Contract Safety',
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
  'API_GATEWAY_OBSERVABILITY_ENABLED',
  'API_GATEWAY_OTEL_ENABLED',
  'NATS_URL',
  'NATS_SERVERS',
  'JETSTREAM',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 6H file: ${filePath}`);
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

function requireReadOnlyInspection(result) {
  const inspection = result?.readOnlyQaInspection;
  const expected = {
    activeAccountMatched: true,
    projectMatched: true,
    contextMatched: true,
    namespaceActive: true,
    apiGatewayReady: true,
    reportsServiceReady: true,
    apiGatewayServiceType: 'ClusterIP',
    reportsServiceType: 'ClusterIP',
    ingressObserved: false,
  };
  for (const [key, expectedValue] of Object.entries(expected)) {
    if (inspection?.[key] !== expectedValue) {
      errors.push(`readOnlyQaInspection.${key} must be ${JSON.stringify(expectedValue)}.`);
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireExactArray(result, 'evidenceReviewed', REQUIRED_EVIDENCE);
requireExactArray(result, 'futureImplementationSequence', REQUIRED_SEQUENCE);
requireReadOnlyInspection(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 6H NATS eventing decision check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 6H NATS eventing decision check passed.');
