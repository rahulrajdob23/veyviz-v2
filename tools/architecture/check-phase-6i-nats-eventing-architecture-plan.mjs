#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-6i-nats-eventing-architecture-plan.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-6i-nats-eventing-architecture-plan.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '6I',
  objective: 'nats-eventing-architecture-plan-and-non-runtime-decision',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  liveMutationPerformed: false,
  readOnlyQaInspectionPerformed: true,
  decisionScope: 'nats-eventing-architecture-plan-only',
  phase6hDecisionReviewed: true,
  reportsObservabilityEvidenceReviewed: true,
  apiGatewayObservabilityEvidenceReviewed: true,
  qaLogsInspectedInMemoryOnly: true,
  rawLogsCommitted: false,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  tenantPayloadsLogged: false,
  eventingArchitecturePlanned: true,
  natsImplementationApproved: false,
  natsImplemented: false,
  jetstreamImplemented: false,
  natsRuntimeResourcesCreated: false,
  natsDeploymentManifestChanged: false,
  natsProductionConfigChanged: false,
  eventingImplementationPerformed: false,
  kubernetesMutationPerformed: false,
  dockerBuildOrPushPerformed: false,
  otelSdkAdded: false,
  collectorAdded: false,
  exporterAdded: false,
  sidecarAdded: false,
  agentAdded: false,
  runtimeInstrumentationChanged: false,
  serviceSourceChanged: false,
  deploymentManifestChanged: false,
  productionConfigChanged: false,
  publicIngressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  dbMutationPerformed: false,
  sharedMongoFallbackRemoved: false,
  secretCreatedOrChanged: false,
  iamChanged: false,
  tenantSemanticsChanged: false,
  tenantAuthorizationChanged: false,
  externalContractsChanged: false,
  cqrsSagaDecisionUnlocked: false,
  cqrsOrSagaImplemented: false,
  readModelImplemented: false,
  globalObservabilityImplemented: false,
  serviceMeshAdded: false,
  tenantSafeChannelPartitioningDefined: true,
  minimalPermissionsDefined: true,
  retentionPolicyDefined: true,
  messageEnvelopeDefined: true,
  externalContractCompatibilityDefined: true,
  firstRuntimePilotCandidate: 'reports-event-publication-only',
  nextPhaseRecommended: '6J decide first NATS runtime pilot boundary',
};

const REQUIRED_SEQUENCE = [
  '6J decide first NATS runtime pilot boundary without implementation',
  '6K implement QA-only NATS broker and one reports publication path only if explicitly approved',
  '6L validate tenant-safe NATS runtime evidence in QA',
  'CQRS/Saga decision remains blocked until NATS runtime evidence and event contracts are approved',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 6I',
  'Objective',
  'Read-Only QA Inspection',
  'Prior Evidence Reviewed',
  'Eventing Topology',
  'Tenant-Safe Channel Partitioning',
  'Message Envelope',
  'Minimal Permissions',
  'Retention Policy',
  'Dependency Readiness',
  'External Contract Compatibility',
  'NATS Implementation Status',
  'CQRS/Sagas Remain Blocked',
  'What Was Not Changed',
  'Future Implementation Sequence',
  'Rollback Note',
  'Audit Criteria',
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
    errors.push(`Missing required Phase 6I file: ${filePath}`);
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
    apiGatewayReady: true,
    reportsServiceReady: true,
    apiGatewayServiceType: 'ClusterIP',
    reportsServiceType: 'ClusterIP',
    ingressObserved: false,
    apiGatewayLogTailInspectedLines: 20,
    reportsLogTailInspectedLines: 20,
    secretLookingRuntimeLogFindings: 0,
  };
  for (const [key, expectedValue] of Object.entries(expected)) {
    if (inspection?.[key] !== expectedValue) {
      errors.push(`readOnlyQaInspection.${key} must be ${JSON.stringify(expectedValue)}.`);
    }
  }
}

function requirePlannedTopology(result) {
  const topology = result?.plannedSubjectTopology;
  if (topology?.environmentPrefix !== 'qa') {
    errors.push('plannedSubjectTopology.environmentPrefix must be qa.');
  }
  if (topology?.tenantPartitionToken !== 'tenant.<tenantId>') {
    errors.push('plannedSubjectTopology.tenantPartitionToken must be tenant.<tenantId>.');
  }
  if (topology?.versionToken !== 'v1') {
    errors.push('plannedSubjectTopology.versionToken must be v1.');
  }
  const examples = topology?.exampleSubjects;
  if (!Array.isArray(examples) || examples.length !== 3) {
    errors.push('plannedSubjectTopology.exampleSubjects must include exactly three examples.');
    return;
  }
  for (const subject of examples) {
    if (!subject.startsWith('qa.tenant.<tenantId>.') || !subject.endsWith('.v1')) {
      errors.push(`planned subject must be tenant-partitioned and versioned: ${subject}`);
    }
  }
}

function requirePermissions(result) {
  const permissions = result?.plannedPermissions;
  if (!permissions?.apiGateway?.publish?.includes('qa.tenant.*.api-gateway.*.v1')) {
    errors.push('apiGateway publish permissions must be scoped to qa.tenant.*.api-gateway.*.v1.');
  }
  if (permissions?.apiGateway?.subscribe?.length !== 0) {
    errors.push('apiGateway subscribe permissions must be empty by default.');
  }
  if (!permissions?.reports?.publish?.includes('qa.tenant.*.reports.*.v1')) {
    errors.push('reports publish permissions must be scoped to qa.tenant.*.reports.*.v1.');
  }
  if (!permissions?.reports?.subscribe?.includes('qa.tenant.*.reports.commands.*.v1')) {
    errors.push('reports subscribe permissions must include reports commands only.');
  }
  if (permissions?.operatorDiagnostics?.readOnly !== true) {
    errors.push('operatorDiagnostics must be readOnly.');
  }
  if (permissions?.operatorDiagnostics?.publish?.length !== 0) {
    errors.push('operatorDiagnostics publish permissions must be empty.');
  }
}

function requireRetentionAndEnvelope(result) {
  const retention = result?.plannedRetentionPolicy;
  if (retention?.defaultRetention !== '24h') {
    errors.push('plannedRetentionPolicy.defaultRetention must be 24h.');
  }
  if (retention?.maxMessageSize !== '64KiB') {
    errors.push('plannedRetentionPolicy.maxMessageSize must be 64KiB.');
  }
  if (retention?.tenantPayloadRetentionAllowed !== false) {
    errors.push('plannedRetentionPolicy.tenantPayloadRetentionAllowed must be false.');
  }
  if (retention?.deadLetterPlanRequiredBeforeRuntime !== true) {
    errors.push('plannedRetentionPolicy.deadLetterPlanRequiredBeforeRuntime must be true.');
  }
  if (retention?.replayPlanRequiredBeforeRuntime !== true) {
    errors.push('plannedRetentionPolicy.replayPlanRequiredBeforeRuntime must be true.');
  }
  requireExactArray(result?.plannedMessageEnvelope, 'requiredFields', REQUIRED_ENVELOPE_FIELDS);
  requireExactArray(result?.plannedMessageEnvelope, 'forbiddenFields', REQUIRED_FORBIDDEN_FIELDS);
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireExactArray(result, 'futureImplementationSequence', REQUIRED_SEQUENCE);
requireReadOnlyInspection(result);
requirePlannedTopology(result);
requirePermissions(result);
requireRetentionAndEnvelope(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 6I NATS eventing architecture plan check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 6I NATS eventing architecture plan check passed.');
