#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-6l-qa-core-nats-reports-runtime-validation.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-6l-qa-core-nats-reports-runtime-validation.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';
const SOURCE_ROOT = args.get('--source-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '6L',
  objective: 'qa-core-nats-reports-publish-runtime-validation',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  liveMutationPerformed: true,
  runtimePilotValidated: 'reports-event-publication-only',
  pilotEnvironment: 'qa',
  pilotService: 'reports',
  pilotAction: 'publish-only',
  pilotNatsMode: 'core-nats',
  natsBrokerCreated: true,
  natsBrokerDeployment: 'qa-core-nats-reports',
  natsBrokerService: 'qa-core-nats-reports',
  natsBrokerServiceType: 'ClusterIP',
  natsMonitoringPortExposedPublicly: false,
  natsAuthSecretCreated: true,
  natsAuthSecretName: 'qa-core-nats-reports-auth',
  natsSecretValuesPrinted: false,
  natsSecretValuesPersistedInRepo: false,
  natsAuthSecretRecreated: false,
  natsAuthSecretRotated: false,
  natsBrokerKeptFromInitialAttempt: true,
  natsAuthSecretKeptFromInitialAttempt: true,
  reportsImageBuiltAndPushed: true,
  reportsImagePinnedByDigest: true,
  reportsDeploymentPatched: true,
  reportsRolloutReady: true,
  finalReportsRolloutReady: true,
  reportsServiceType: 'ClusterIP',
  reportsNatsPublisherEnabled: true,
  reportsNatsEnvironment: 'qa',
  reportsNatsTenantSafe: true,
  reportsNatsSubjectPrefix: 'qa.tenant',
  reportsNatsServersFromSecretRef: true,
  reportsSafePatchMethod: 'json-patch-preserve-existing-env-list',
  reportsExistingEnvPreserved: true,
  reportsNatsEnvAppendedOrOverwrittenOnly: true,
  approvedSubjectPublished: 'qa.tenant.qa-nats-smoke.reports.report-generated.v1',
  approvedSubjectsOnly: true,
  tenantPartitionSource: 'authenticated-tenant-context',
  syntheticTenantUsed: 'qa-nats-smoke',
  messageEnvelopeMetadataOnly: true,
  forbiddenEnvelopeFieldsBlocked: true,
  natsHealthStatus: 'ok',
  natsInMessagesIncreased: true,
  initialReportsPatchFailed: true,
  initialFailureReason: 'strategic-merge-env-list-replaced-required-runtime-env',
  initialRollbackPerformed: true,
  initialRollbackRestoredReportsReady: true,
  retryReportsPatchFailed: true,
  retryFailureReason: 'ReportsNatsPublisher Nest DI Object dependency',
  retryRollbackPerformed: true,
  firstRemediationRetryFailed: true,
  firstRemediationRetryFailureReason: 'reports-nats-publisher-constructor-env-injected-as-object',
  phase6KSourceBugFound: true,
  phase6KSourceBug: 'reports-nats-publisher-constructor-env-injected-as-object',
  sourceBugConfirmed: true,
  sourceBugFixed: true,
  reportsNatsPublisherConstructorDependencyRemoved: true,
  reportsNatsPublisherNestInjectableNoConstructorDeps: true,
  reportsNatsPublisherNestInstantiationValidated: true,
  sourceRemediationApplied: true,
  secondRetryImageBuiltAndPushed: true,
  secondRetryReportsRolloutReady: true,
  rollbacksPerformed: 2,
  rollbackPerformed: true,
  rollbackPerformedScope: 'initial-and-retry-failed-reports-rollouts-only',
  jetStreamImplemented: false,
  streamsImplemented: false,
  consumersImplemented: false,
  durableConsumersImplemented: false,
  pullConsumersImplemented: false,
  kvBucketsImplemented: false,
  objectStoresImplemented: false,
  retentionPoliciesImplemented: false,
  replayImplemented: false,
  redeliveryImplemented: false,
  persistenceSemanticsImplemented: false,
  businessLogicConsumersImplemented: false,
  cqrsImplemented: false,
  sagasImplemented: false,
  readModelsImplemented: false,
  outboxImplemented: false,
  redisBridgeImplemented: false,
  serviceMeshAdded: false,
  globalObservabilityRolloutImplemented: false,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  dbMutationPerformed: false,
  iamChanged: false,
  publicIngressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  deploymentManifestChanged: false,
  productionConfigChanged: false,
  tenantSemanticsChanged: false,
  tenantAuthorizationChanged: false,
  externalContractsChanged: false,
  externalRedisContractChanged: false,
  machineMtlsContractChanged: false,
};

const REQUIRED_SECRET_KEYS = ['username', 'password', 'servers'];
const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 6L',
  'Objective',
  'Live Mutation Scope',
  'NATS Broker Resource Evidence',
  'NATS Auth Secret Metadata Only',
  'Reports Source Remediation',
  'Reports Image And Rollout Evidence',
  'Reports Env Gate Evidence',
  'Published Subject Evidence',
  'NATS `/varz` ingress increases',
  'Reports Health Evidence',
  'Tenant Safety',
  'External Contract Safety',
  'JetStream Blocked Evidence',
  'Consumer/CQRS/Outbox/Redis Bridge Blocked Evidence',
  'Rollback Record',
  'What Was Not Changed',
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
    errors.push(`Missing required Phase 6L file: ${filePath}`);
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

function requireReportsHealth(result) {
  const health = result?.reportsTcpHealth;
  if (!health || typeof health !== 'object') {
    errors.push('reportsTcpHealth must exist.');
    return;
  }
  if (health.liveStatus !== 'pass') errors.push('reportsTcpHealth.liveStatus must be pass.');
  if (health.readyStatus !== 'pass') errors.push('reportsTcpHealth.readyStatus must be pass.');
  if (!['pass', 'warn'].includes(health.deepStatus)) {
    errors.push('reportsTcpHealth.deepStatus must be pass or warn.');
  }
}

function requireNatsMessageIncrease(result) {
  if (typeof result?.natsVarzBeforeInMessages !== 'number') {
    errors.push('natsVarzBeforeInMessages must be a number.');
  }
  if (typeof result?.natsVarzAfterInMessages !== 'number') {
    errors.push('natsVarzAfterInMessages must be a number.');
  }
  if (
    typeof result?.natsVarzBeforeInMessages === 'number' &&
    typeof result?.natsVarzAfterInMessages === 'number' &&
    result.natsVarzAfterInMessages <= result.natsVarzBeforeInMessages
  ) {
    errors.push('natsVarzAfterInMessages must be greater than natsVarzBeforeInMessages.');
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

function requireSourceRemediation() {
  const publisherSource = readRequiredFile(
    join(SOURCE_ROOT, 'services/reports/src/events/reports-nats-publisher.ts'),
  );
  const specSource = readRequiredFile(
    join(SOURCE_ROOT, 'services/reports/src/events/reports-nats-publisher.spec.ts'),
  );
  requireFragments('reports NATS publisher source', publisherSource, [
    'export class ReportsNatsPublisher',
    'isEnabled(env: NodeJS.ProcessEnv = process.env)',
    'publish(input: ReportsNatsPublishInput, env: NodeJS.ProcessEnv = process.env)',
    'buildCoreNatsConnectOptions(servers)',
    'decodeURIComponent(parsed.username)',
    'decodeURIComponent(parsed.password)',
  ]);
  const classMatch = publisherSource.match(/export\s+class\s+ReportsNatsPublisher\b[\s\S]*?^}/m);
  const constructorMatch = classMatch?.[0]?.match(/constructor\s*\(([^)]*)\)/);
  if (constructorMatch && constructorMatch[1].trim()) {
    errors.push('ReportsNatsPublisher must not declare constructor parameters.');
  }
  requireFragments('reports NATS publisher spec', specSource, [
    'can be instantiated by Nest without an Object env dependency',
    'splits credential-bearing Core NATS server URLs into explicit auth options',
  ]);
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireExactArray(result, 'natsAuthSecretKeys', REQUIRED_SECRET_KEYS);
requireReportsHealth(result);
requireNatsMessageIncrease(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
requireSourceRemediation();
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 6L QA Core NATS reports runtime validation check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 6L QA Core NATS reports runtime validation check passed.');
