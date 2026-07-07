#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-6j-nats-runtime-pilot-boundary-decision.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-6j-nats-runtime-pilot-boundary-decision.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '6J',
  objective: 'decide-first-nats-runtime-pilot-boundary',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  liveMutationPerformed: false,
  decisionScope: 'nats-runtime-pilot-boundary-decision-only',
  readOnlyQaInspectionPerformed: true,
  phase6iArchitecturePlanReviewed: true,
  firstRuntimePilotBoundaryApproved: true,
  firstRuntimePilotBoundary: 'reports-event-publication-only',
  pilotEnvironment: 'qa',
  pilotService: 'reports',
  pilotAction: 'publish-only',
  pilotNatsMode: 'core-nats',
  coreNatsPilotApprovedForNextPhase: true,
  coreNatsImplementationPerformedByThisPhase: false,
  pilotSubjectPrefix: 'qa.tenant.<tenantId>.reports',
  tenantPartitionSource: 'authenticated-tenant-context',
  messageEnvelopeApproved: true,
  pilotSubscriberApproved: false,
  operatorDiagnosticsSubscriberApproved: true,
  operatorDiagnosticsReadOnly: true,
  jetstreamRequiredForPilot: false,
  jetstreamApproved: false,
  jetstreamImplemented: false,
  replayRequiredForPilot: false,
  retentionRequiredForPilot: false,
  durableConsumerRequiredForPilot: false,
  deadLetterRequiredForPilot: false,
  outboxRequiredForPilot: false,
  redisBridgeRequiredForPilot: false,
  natsImplementationApprovedForThisPhase: false,
  natsImplementedByThisPhase: false,
  natsRuntimeResourcesCreated: false,
  natsDeploymentManifestChanged: false,
  natsProductionConfigChanged: false,
  serviceSourceChanged: false,
  deploymentManifestChanged: false,
  productionConfigChanged: false,
  secretCreatedOrChanged: false,
  dbMutationPerformed: false,
  iamChanged: false,
  publicIngressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  tenantSemanticsChanged: false,
  tenantAuthorizationChanged: false,
  externalContractsChanged: false,
  externalRedisContractChanged: false,
  machineMtlsContractChanged: false,
  cqrsSagaDecisionUnlocked: false,
  cqrsOrSagaImplemented: false,
  readModelImplemented: false,
  serviceMeshAdded: false,
  globalObservabilityImplemented: false,
  nextPhaseRecommended: '6K implement QA-only Core NATS broker and reports publish-only pilot',
};

const REQUIRED_PILOT_SUBJECTS = [
  'qa.tenant.<tenantId>.reports.report-generated.v1',
  'qa.tenant.<tenantId>.reports.report-failed.v1',
];

const REQUIRED_ENVELOPE_FIELDS = [
  'eventId',
  'eventType',
  'eventVersion',
  'tenantId',
  'sourceService',
  'occurredAt',
  'correlationId',
  'schemaVersion',
];

const REQUIRED_FORBIDDEN_FIELDS = [
  'tenant payloads',
  'JWTs',
  'service credentials',
  'Mongo URIs',
  'Redis URLs',
  'private keys',
  'camera stream credentials',
  'signed URLs',
  'raw report contents',
  'raw media payloads',
];

const REQUIRED_SEQUENCE = [
  '6K implement QA-only Core NATS broker and reports publish-only pilot if explicitly approved',
  '6L validate tenant-safe NATS runtime evidence in QA',
  '6M decide whether JetStream is needed after Core NATS pilot evidence',
  'CQRS/Saga decision remains blocked until NATS runtime evidence and event contracts are approved',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 6J',
  'Objective',
  'Decision Summary',
  'Phase 6I Input Reviewed',
  'Why Reports Is The First Pilot',
  'Why Publish-Only',
  'Why Core NATS Is Enough For The First Pilot',
  'Why JetStream Is Not Approved',
  'Approved Pilot Subjects',
  'Tenant Partitioning Source',
  'Message Envelope',
  'Forbidden Envelope Fields',
  'Operator Diagnostics Boundary',
  'What Is Not Approved',
  'External Contract Safety',
  'Tenant Safety',
  'Future Implementation Sequence',
  'Rollback Note',
  'Audit Criteria',
  'Phase 6J approves the boundary for a future QA-only Core NATS pilot.',
  'Phase 6J does not implement NATS.',
  'Phase 6J does not approve JetStream.',
  'Phase 6J does not approve CQRS/Sagas.',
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
  'NATS_URL',
  'NATS_SERVERS',
  'JETSTREAM',
  'REPORTS_DATABASE_CONFIG_OPT_IN',
  'reports-db-opt-in',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 6J file: ${filePath}`);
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
    reportsServiceReady: true,
    apiGatewayReady: true,
    reportsServiceType: 'ClusterIP',
    apiGatewayServiceType: 'ClusterIP',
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
requireReadOnlyInspection(result);
requireExactArray(result, 'pilotSubjects', REQUIRED_PILOT_SUBJECTS);
requireExactArray(result, 'requiredEnvelopeFields', REQUIRED_ENVELOPE_FIELDS);
requireExactArray(result, 'forbiddenEnvelopeFields', REQUIRED_FORBIDDEN_FIELDS);
requireExactArray(result, 'futureImplementationSequence', REQUIRED_SEQUENCE);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 6J NATS runtime pilot boundary decision check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 6J NATS runtime pilot boundary decision check passed.');
