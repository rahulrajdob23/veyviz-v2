#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-6b-observability-backend-minimal-otel-decision.json';
const REPORT_PATH =
  args.get('--report') ??
  'docs/architecture/phase-6b-observability-backend-minimal-otel-decision.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '6B',
  objective: 'observability-backend-and-minimal-opentelemetry-approach-decision',
  liveMutationPerformed: false,
  readOnlyQaInspectionPerformed: true,
  observabilityImplemented: false,
  otelSdkAdded: false,
  collectorAdded: false,
  exporterAdded: false,
  sidecarAdded: false,
  agentAdded: false,
  runtimeInstrumentationChanged: false,
  serviceSourceChanged: false,
  deploymentManifestChanged: false,
  productionConfigChanged: false,
  tenantSemanticsChanged: false,
  externalContractsChanged: false,
  natsImplemented: false,
  cqrsOrSagaImplemented: false,
  serviceMeshAdded: false,
  publicIngressCreated: false,
  rawLogsCommitted: false,
  secretValuesPrinted: false,
  tenantPayloadsLogged: false,
  secretDecodedOrPersisted: false,
  tenantSafeTraceRulesDefined: true,
  tenantSafeLogRulesDefined: true,
  metricRulesDefined: true,
  redactionRulesDefined: true,
  natsDecisionBlocked: true,
  cqrsSagaDecisionBlocked: true,
  backendDecision: 'google-cloud-observability-qa-baseline',
  minimalOtelApproach: 'future-single-service-otlp-via-qa-collector',
};

const REQUIRED_SEQUENCE = [
  '6C instrument one low-risk service with approved minimal OpenTelemetry SDK wiring only',
  '6D validate tenant-safe traces, logs, and metrics in QA before expansion',
  '6E decide service-by-service instrumentation expansion from evidence',
  'NATS decision remains blocked until observability evidence identifies eventing need',
  'CQRS/Saga decision remains blocked until observability and eventing evidence exists',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 6B',
  'Objective',
  'Current QA Runtime Status',
  'Backend Decision',
  'Minimal OpenTelemetry Approach',
  'Tenant-Safe Trace Rules',
  'Tenant-Safe Log Rules',
  'Metric Rules',
  'Redaction Rules',
  'Forbidden Telemetry Fields',
  'Runtime Evidence Gaps',
  'NATS And CQRS Block',
  'Future Instrumentation Sequence',
  'What Was Not Changed',
  'Rollback Note',
  'Audit Criteria',
  'google-cloud-observability-qa-baseline',
  'future-single-service-otlp-via-qa-collector',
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

const PROTECTED_PRODUCTION_MARKERS = ['REPORTS_DATABASE_CONFIG_OPT_IN', 'reports-db-opt-in'];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 6B file: ${filePath}`);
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

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireExactArray(result, 'futureInstrumentationSequence', REQUIRED_SEQUENCE);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 6B observability backend decision check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 6B observability backend decision check passed.');
