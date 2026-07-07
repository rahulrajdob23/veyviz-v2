#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-6n-qa-core-nats-pilot-retention-decision.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-6n-qa-core-nats-pilot-retention-decision.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '6N',
  objective: 'qa-core-nats-pilot-retention-expansion-teardown-decision',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  liveMutationPerformed: false,
  decisionScope: 'qa-core-nats-pilot-retention-decision-only',
  phase6LPilotEvidenceReviewed: true,
  phase6MJetStreamDecisionReviewed: true,
  qaCoreNatsPilotReady: true,
  reportsServiceReady: true,
  qaCoreNatsServiceType: 'ClusterIP',
  reportsServiceType: 'ClusterIP',
  ingressAbsent: true,
  pilotRetentionDecision: 'keep',
  pilotKeptForFurtherEvidence: true,
  teardownApproved: false,
  teardownPerformed: false,
  nextEventingExpansionApproved: false,
  nextEventingServiceApproved: null,
  coreNatsRemainsLimitedToReportsPilot: true,
  approvedRuntimePilot: 'reports-event-publication-only',
  jetstreamDecision: 'not-required-yet',
  jetstreamRequiredNow: false,
  jetstreamApproved: false,
  jetstreamImplemented: false,
  streamsImplemented: false,
  consumersImplemented: false,
  durableConsumersImplemented: false,
  replayRequired: false,
  retentionRequired: false,
  persistenceRequired: false,
  natsBrokerChanged: false,
  natsSecretChanged: false,
  natsSecretRotated: false,
  natsRuntimeResourcesChanged: false,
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

const REQUIRED_EXPANSION_CRITERIA = [
  'second service eventing need proven by observability evidence',
  'tenant-safe event contract approved',
  'runtime rollback plan approved',
  'external Redis and mTLS contracts preserved',
  'JetStream need proven separately before enabling streams or consumers',
];

const REQUIRED_TEARDOWN_CRITERIA = [
  'operator chooses cost cleanup',
  'reports pilot no longer needed for evidence',
  'teardown packet explicitly approves deleting qa-core-nats-reports deployment service and secret',
];

const REQUIRED_SEQUENCE = [
  '6O close eventing pilot decision track or prepare QA NATS cleanup packet',
  'JetStream remains blocked until replay, retention, durable consumers, or persistence is proven necessary',
  'CQRS/Saga decision remains blocked until eventing contracts and runtime evidence are broader than reports publish-only',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 6N',
  'Objective',
  'Phase 6L Evidence Reviewed',
  'Phase 6M JetStream Decision Reviewed',
  'Current QA Core NATS State',
  'Retention Decision',
  'Why Expansion Is Not Approved',
  'Why Teardown Is Not Approved',
  'Why JetStream Remains Blocked',
  'Why CQRS/Sagas Remain Blocked',
  'Tenant Safety',
  'External Contract Safety',
  'Future Expansion Criteria',
  'Future Teardown Criteria',
  'What Was Not Changed',
  'Rollback Note',
  'Audit Criteria',
  'Phase 6N keeps the QA Core NATS reports pilot for further evidence.',
  'Phase 6N does not expand NATS.',
  'Phase 6N does not tear down NATS.',
  'Phase 6N does not enable JetStream.',
  'Phase 6N does not unlock CQRS/Sagas.',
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
    errors.push(`Missing required Phase 6N file: ${filePath}`);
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
requireExactArray(result, 'approvedRuntimeSubjects', APPROVED_SUBJECTS);
requireExactArray(result, 'futureExpansionCriteria', REQUIRED_EXPANSION_CRITERIA);
requireExactArray(result, 'futureTeardownCriteria', REQUIRED_TEARDOWN_CRITERIA);
requireExactArray(result, 'futureImplementationSequence', REQUIRED_SEQUENCE);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 6N QA Core NATS pilot retention decision check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 6N QA Core NATS pilot retention decision check passed.');
