#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-8a-production-readiness-gate-plan.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-8a-production-readiness-gate-plan.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '8A',
  objective: 'production-readiness-security-load-test-and-go-no-go-gate-plan',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  liveMutationPerformed: false,
  decisionScope: 'production-readiness-gate-plan-only',
  phase3QaRuntimeFoundationClosed: true,
  phase4HealthReadinessClosed: true,
  phase5DbOptInClosedForReportsAndRecordings: true,
  phase6ObservabilityAndEventingPilotClosed: true,
  qaRuntimeObserved: true,
  qaRuntimeReady: false,
  qaRuntimeReadinessBlocker: 'recordings-service not ready in read-only QA inspection',
  qaServicesClusterIpOnly: true,
  qaIngressAbsent: true,
  qaCoreNatsPilotRetained: true,
  qaCoreNatsExpansionApproved: false,
  jetstreamApproved: false,
  cqrsSagaApproved: false,
  productionPromotionApproved: false,
  publicIngressApproved: false,
  loadTestExecutionApproved: false,
  securityTestExecutionApproved: false,
  backupRestoreExecutionApproved: false,
  drExecutionApproved: false,
  productionReadinessGateCreated: true,
  goNoGoDecision: 'no-go-until-required-evidence-passes',
  goNoGoApproved: false,
  tenantSemanticsChanged: false,
  tenantAuthorizationChanged: false,
  tenantDataMoved: false,
  tenantDataSeeded: false,
  tenantDataDeleted: false,
  tenantDataExported: false,
  externalContractsChanged: false,
  externalRedisContractChanged: false,
  machineMtlsContractChanged: false,
  serviceClientContractChanged: false,
  productionConfigChanged: false,
  deploymentManifestChanged: false,
  serviceSourceChanged: false,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  rawLogsCommitted: false,
  publicIngressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  dbMutationPerformed: false,
  iamChanged: false,
  natsRuntimeResourcesChanged: false,
  jetstreamImplemented: false,
  cqrsOrSagaImplemented: false,
  serviceMeshAdded: false,
  nextRecommendedPhase: '8B load-test-and-security-execution-plan',
};

const REQUIRED_READY_DEPLOYMENTS = [
  'qa-core-nats-reports',
  'reports-service',
  'api-gateway',
  'topology-service',
  'alerts-service',
];

const REQUIRED_NOT_READY_DEPLOYMENTS = ['recordings-service'];

const REQUIRED_PRE_PRODUCTION_EVIDENCE = [
  'tenant-negative tests',
  'auth and permission regression tests',
  'public ingress/DNS/TLS decision if exposure is approved',
  'load test baseline',
  'soak test baseline',
  'backup and restore proof',
  'disaster recovery procedure',
  'secret rotation procedure',
  'observability/alerting proof',
  'cost-control proof',
  'rollback/release runbook',
  'external AI/service-client contract non-regression',
];

const REQUIRED_BLOCKERS = [
  'recordings-service not ready in read-only QA inspection',
  'no public ingress approval',
  'no production promotion approval',
  'no load-test execution evidence',
  'no backup/restore execution evidence',
  'no DR execution evidence',
  'no security scan execution evidence',
  'QA Core NATS retained but not production approved',
  'JetStream blocked',
  'CQRS/Sagas blocked',
  'DB expansion held beyond reports and recordings',
];

const REQUIRED_SEQUENCE = [
  '8B create load-test and security execution packet',
  '8C execute QA load baseline if explicitly approved',
  '8D execute backup/restore and DR validation if explicitly approved',
  '8E production promotion gate if all evidence passes',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 8A',
  'Objective',
  'Current Completed Architecture Tracks',
  'QA Runtime Status',
  'DB Isolation Status',
  'Health/Readiness Status',
  'Observability Status',
  'Eventing Status',
  'Public Ingress Status',
  'Production Promotion Status',
  'Tenant Safety Requirements',
  'External Contract Requirements',
  'Security Gate',
  'Load-Test Gate',
  'Backup/Restore Gate',
  'DR Gate',
  'Cost-Control Gate',
  'Rollback/Release Gate',
  'Go/No-Go Decision',
  'Current Blockers',
  'Future Sequence',
  'What Was Not Changed',
  'Rollback Note',
  'Audit Criteria',
  'Phase 8A does not approve production promotion.',
  'Phase 8A does not approve public ingress.',
  'Phase 8A does not execute load tests.',
  'Phase 8A does not mutate production.',
  'Phase 8A creates the go/no-go gate only.',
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
  'NATS_URL',
  'NATS_SERVERS',
  'REPORTS_NATS_PUBLISH_ENABLED',
  'REPORTS_NATS_ENVIRONMENT',
  'REPORTS_NATS_SERVERS',
  'REPORTS_NATS_TENANT_SAFE',
  'JETSTREAM',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 8A file: ${filePath}`);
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
requireExactArray(result, 'qaReadyDeployments', REQUIRED_READY_DEPLOYMENTS);
requireExactArray(result, 'qaNotReadyDeployments', REQUIRED_NOT_READY_DEPLOYMENTS);
requireExactArray(result, 'requiredPreProductionEvidence', REQUIRED_PRE_PRODUCTION_EVIDENCE);
requireExactArray(result, 'currentBlockers', REQUIRED_BLOCKERS);
requireExactArray(result, 'futureImplementationSequence', REQUIRED_SEQUENCE);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 8A production readiness gate plan check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 8A production readiness gate plan check passed.');
