#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-6m-jetstream-necessity-decision.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-6m-jetstream-necessity-decision.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '6M',
  objective: 'decide-whether-jetstream-is-needed-after-core-nats-pilot-evidence',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  liveMutationPerformed: false,
  decisionScope: 'jetstream-necessity-decision-only',
  phase6LPilotEvidenceReviewed: true,
  coreNatsPilotSucceeded: true,
  coreNatsPilotMode: 'reports-publish-only',
  approvedSubjectPublishedIn6L: 'qa.tenant.qa-nats-smoke.reports.report-generated.v1',
  natsInMessagesIncreasedIn6L: true,
  reportsHealthAccepted: 'pass/pass/pass',
  jetstreamDecision: 'not-required-yet',
  jetstreamRequiredNow: false,
  jetstreamApproved: false,
  jetstreamImplemented: false,
  streamsApproved: false,
  streamsImplemented: false,
  consumersApproved: false,
  consumersImplemented: false,
  durableConsumersApproved: false,
  durableConsumersImplemented: false,
  replayRequired: false,
  retentionRequired: false,
  redeliveryRequired: false,
  persistenceRequired: false,
  acknowledgedPublishRequired: false,
  exactlyOnceRequired: false,
  keyValueStoreRequired: false,
  objectStoreRequired: false,
  coreNatsRemainsApprovedForReportsPilot: true,
  nextEventingExpansionApproved: false,
  nextEventingServiceApproved: null,
  natsRuntimeResourcesChanged: false,
  natsBrokerChanged: false,
  natsSecretChanged: false,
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
  externalRedisContractChanged: false,
  machineMtlsContractChanged: false,
  publicIngressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  cqrsSagaDecisionUnlocked: false,
  cqrsOrSagaImplemented: false,
  readModelImplemented: false,
  outboxImplemented: false,
  redisBridgeImplemented: false,
  serviceMeshAdded: false,
  globalObservabilityImplemented: false,
};

const APPROVED_SUBJECTS = [
  'qa.tenant.<tenantId>.reports.report-generated.v1',
  'qa.tenant.<tenantId>.reports.report-failed.v1',
];

const REQUIRED_SEQUENCE = [
  '6N decide whether to keep, expand, or tear down QA Core NATS pilot',
  'JetStream remains blocked until replay, retention, durable consumers, or persistence is proven necessary',
  'CQRS/Saga decision remains blocked until eventing contracts and runtime evidence are broader than reports publish-only',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 6M',
  'Objective',
  'Core NATS Pilot Evidence Reviewed',
  'JetStream Decision',
  'Why JetStream Is Not Required Yet',
  'Core NATS vs JetStream Trade-Off',
  'Replay/Retention/Durable Consumer Assessment',
  'Acknowledged Publish/Exactly-Once Assessment',
  'Key-Value/Object-Store Assessment',
  'Tenant Safety',
  'External Contract Safety',
  'What Was Not Changed',
  'Future Implementation Sequence',
  'Rollback Note',
  'Audit Criteria',
  'Phase 6M does not enable JetStream.',
  'Phase 6M does not create streams or consumers.',
  'Phase 6M does not unlock CQRS/Sagas.',
  'Core NATS remains approved only for the current reports publish-only pilot.',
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
  'REPORTS_NATS_PUBLISH_ENABLED',
  'REPORTS_NATS_ENVIRONMENT',
  'REPORTS_NATS_SERVERS',
  'REPORTS_NATS_TENANT_SAFE',
  'JETSTREAM',
  'REPORTS_DATABASE_CONFIG_OPT_IN',
  'reports-db-opt-in',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 6M file: ${filePath}`);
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
    if (result[key] !== expected) errors.push(`${key} must be ${JSON.stringify(expected)}.`);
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
    if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
  }
}

function scanForbiddenFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (source.includes(fragment))
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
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
    if (entry.isDirectory()) files.push(...listFiles(child));
    else if (entry.isFile()) files.push(child);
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

requireExactValues(result);
requireExactArray(result, 'coreNatsApprovedSubjects', APPROVED_SUBJECTS);
requireExactArray(result, 'futureImplementationSequence', REQUIRED_SEQUENCE);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 6M JetStream necessity decision check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 6M JetStream necessity decision check passed.');
