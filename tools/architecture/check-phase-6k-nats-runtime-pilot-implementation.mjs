#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-6k-nats-runtime-pilot-implementation.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-6k-nats-runtime-pilot-implementation.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';
const SOURCE_ROOT = args.get('--source-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '6K',
  objective: 'implement-qa-core-nats-reports-publication-pilot',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  phase6JCommit: 'a5423af',
  phase6KImplemented: true,
  runtimePilotImplemented: 'reports-event-publication-only',
  pilotEnvironment: 'qa',
  pilotService: 'reports',
  pilotAction: 'publish-only',
  pilotNatsMode: 'core-nats',
  implementationScope: 'reports-service-source-only',
  coreNatsPublisherCodeAdded: true,
  reportsOnlySourceChanged: true,
  qaOnlyConfigGateAdded: true,
  disabledByDefault: true,
  officialNatsPackageAddedToReports: true,
  deploymentPerformed: false,
  liveMutationPerformed: false,
  kubernetesMutated: false,
  dockerBuildOrPushPerformed: false,
  brokerRuntimeCreated: false,
  natsRuntimeResourcesCreated: false,
  productionConfigMutated: false,
  deploymentManifestChanged: false,
  serviceSourceChangedOutsideReports: false,
  tenantPartitionSource: 'authenticated-tenant-context',
  tenantIdFromRequestBodyAllowed: false,
  tenantIdFromQueryAllowed: false,
  tenantIdFromUnauthenticatedHeadersAllowed: false,
  tenantIdFromEventPayloadAllowed: false,
  messageEnvelopeImplemented: true,
  forbiddenEnvelopeFieldsBlocked: true,
  reportGeneratedPublishPathAdded: true,
  reportFailedPublishPathAdded: true,
  publishFailureBreaksReportGeneration: false,
  runtimeConsumersImplemented: false,
  businessLogicConsumersImplemented: false,
  diagnosticSubscriberImplemented: false,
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
  cqrsImplemented: false,
  sagasImplemented: false,
  readModelsImplemented: false,
  outboxImplemented: false,
  redisBridgeImplemented: false,
  serviceMeshAdded: false,
  globalObservabilityRolloutImplemented: false,
  secretCreatedOrChanged: false,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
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
};

const APPROVED_SUBJECTS = [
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

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 6K',
  'Objective',
  'Baseline',
  'Implementation Summary',
  'Approved Subjects',
  'Tenant Partitioning',
  'Event Envelope',
  'Forbidden Event Fields',
  'QA-Only Gate',
  'What Was Not Changed',
  'Explicit Blocks',
  'Tests And Guardrails',
  'External Contract Safety',
  'Tenant Safety',
  'Rollback Note',
  'Audit Criteria',
  'Phase 6K implements source code only.',
  'No other subjects are approved by Phase 6K.',
  'Phase 6K does not implement:',
];

const REQUIRED_SOURCE_FILES = [
  'services/reports/src/events/reports-nats-publisher.ts',
  'services/reports/src/events/reports-nats-publisher.spec.ts',
  'services/reports/src/domains/reports/reports.service.ts',
  'services/reports/src/services/reports.service.ts',
  'services/reports/src/modules/reports.module.ts',
];

const REQUIRED_SOURCE_FRAGMENTS = [
  'REPORTS_NATS_PUBLISH_ENABLED',
  'REPORTS_NATS_ENVIRONMENT',
  'REPORTS_NATS_SERVERS',
  'REPORTS_NATS_TENANT_SAFE',
  'qa.tenant.<tenantId>.reports.report-generated.v1',
  'qa.tenant.<tenantId>.reports.report-failed.v1',
  "source: 'authenticated-tenant-context'",
  "'report-generated'",
  "'report-failed'",
  "await import('nats')",
  '@Injectable()',
  'export class ReportsNatsPublisher',
  'isEnabled(env: NodeJS.ProcessEnv = process.env)',
  'publish(input: ReportsNatsPublishInput, env: NodeJS.ProcessEnv = process.env)',
  'resolveReportsNatsPublisherConfig(env)',
];

const FORBIDDEN_SOURCE_PATTERNS = [
  /\bjetstream\b/i,
  /\bJetStream\b/,
  /\.subscribe\s*\(/,
  /\.request\s*\(/,
  /\bconsumer\b/i,
  /\bdurable\b/i,
  /\bpullConsumer\b/i,
  /\bobjectStore\b/i,
  /\bkv\s*\(/i,
  /\boutbox\b/i,
  /\bredisBridge\b/i,
  /\bcqrs\b/i,
  /\bsaga\b/i,
  /\breadModel\b/i,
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
    errors.push(`Missing required Phase 6K file: ${filePath}`);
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

function scanForbiddenPatterns(filePath, source, patterns) {
  for (const pattern of patterns) {
    if (pattern.test(source)) {
      errors.push(`${filePath} contains forbidden source pattern: ${pattern}`);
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

function requireSourceBoundary() {
  for (const filePath of REQUIRED_SOURCE_FILES) {
    readRequiredFile(join(SOURCE_ROOT, filePath));
  }

  const publisherSource = readRequiredFile(
    join(SOURCE_ROOT, 'services/reports/src/events/reports-nats-publisher.ts'),
  );
  const publisherSpecSource = readRequiredFile(
    join(SOURCE_ROOT, 'services/reports/src/events/reports-nats-publisher.spec.ts'),
  );
  const domainSource = readRequiredFile(
    join(SOURCE_ROOT, 'services/reports/src/domains/reports/reports.service.ts'),
  );
  const serviceSource = readRequiredFile(
    join(SOURCE_ROOT, 'services/reports/src/services/reports.service.ts'),
  );
  const moduleSource = readRequiredFile(
    join(SOURCE_ROOT, 'services/reports/src/modules/reports.module.ts'),
  );
  const reportsPackage = readJson(join(SOURCE_ROOT, 'services/reports/package.json'));
  const rootPackageSource = readRequiredFile(join(SOURCE_ROOT, 'package.json'));

  requireFragments('reports NATS publisher source', publisherSource, REQUIRED_SOURCE_FRAGMENTS);
  requireReportsPublisherHasNoConstructorDependencies(publisherSource);
  requireFragments('reports NATS publisher spec', publisherSpecSource, [
    'report-generated',
    'report-failed',
    'authenticated tenant context',
    'rejects forbidden fields',
    'disabled unless QA',
    'does not connect or publish when disabled',
    'can be instantiated by Nest without an Object env dependency',
  ]);
  requireFragments('reports domain source', domainSource, [
    'requireInternalServiceToken(payload)',
    'createReportsNatsTenantContextFromAuthenticatedTenant(tenantId)',
  ]);
  requireFragments('reports service source', serviceSource, [
    'publishReportGeneratedEvent',
    'publishReportFailedEvent',
    'Report NATS publication skipped',
    'Report NATS failure publication skipped',
  ]);
  requireFragments('reports module source', moduleSource, ['ReportsNatsPublisher']);
  if (reportsPackage?.dependencies?.nats !== '^2.29.3') {
    errors.push('services/reports/package.json must depend on nats ^2.29.3.');
  }
  if (!rootPackageSource.includes('architecture:phase-6k-nats-runtime-pilot-implementation')) {
    errors.push('package.json must wire architecture:phase-6k-nats-runtime-pilot-implementation.');
  }
  scanForbiddenPatterns(
    'reports NATS publisher source',
    publisherSource,
    FORBIDDEN_SOURCE_PATTERNS,
  );
}

function requireReportsPublisherHasNoConstructorDependencies(source) {
  const classMatch = source.match(/export\s+class\s+ReportsNatsPublisher\b[\s\S]*?^}/m);
  if (!classMatch) {
    errors.push('ReportsNatsPublisher class must exist.');
    return;
  }

  const constructorMatch = classMatch[0].match(/constructor\s*\(([^)]*)\)/);
  if (constructorMatch && constructorMatch[1].trim()) {
    errors.push('ReportsNatsPublisher must not declare constructor parameters.');
  }

  for (const forbidden of [
    'constructor(private readonly env',
    'constructor(private',
    'constructor(public',
    'constructor(protected',
  ]) {
    if (classMatch[0].includes(forbidden)) {
      errors.push(`ReportsNatsPublisher contains forbidden constructor dependency: ${forbidden}`);
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireExactArray(result, 'approvedSubjects', APPROVED_SUBJECTS);
requireExactArray(result, 'requiredEnvelopeFields', REQUIRED_ENVELOPE_FIELDS);
requireExactArray(result, 'forbiddenEnvelopeFields', REQUIRED_FORBIDDEN_FIELDS);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
requireSourceBoundary();
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 6K NATS runtime pilot implementation check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 6K NATS runtime pilot implementation check passed.');
