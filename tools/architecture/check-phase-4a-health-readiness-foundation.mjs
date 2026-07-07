#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ARTIFACT_PATH = 'artifacts/architecture/phase-4a-health-readiness-foundation.json';
const REPORT_PATH = 'docs/architecture/phase-4a-health-readiness-foundation.md';

const REQUIRED_VALUES = {
  phase: '4A-A',
  objective: 'health-check-api-and-readiness-guardrail-foundation',
  foundationOnly: true,
  runtimeBehaviorChanged: false,
  serviceSourceChanged: false,
  deploymentChanged: false,
  liveMutationPerformed: false,
  productionConfigChanged: false,
  tenantSemanticsChanged: false,
  externalContractsChanged: false,
  natsOrServiceMeshAdded: false,
  reportsDbOptInScope: 'reports-only',
  tenantDataMovedSeededMigratedDeletedOrExported: false,
};

const REQUIRED_HEALTH_MODEL_KEYS = [
  'liveness',
  'readiness',
  'dependencyReadiness',
  'deepReadiness',
];

const REQUIRED_HTTP_PATHS = ['/health/live', '/health/ready', '/health/deep'];

const REQUIRED_TCP_COMMANDS = ['cmd: health.live', 'cmd: health.ready', 'cmd: health.deep'];

const REQUIRED_TENANT_RULES = [
  'health responses must not expose tenant data',
  'health checks must not bypass tenant authorization',
  'tenant-aware deep checks must use synthetic or metadata-only probes',
  'readiness must not claim cross-tenant visibility',
  'DB isolation does not replace tenant authorization',
  'tenant semantics unchanged',
  'reports DB opt-in remains reports-only',
  'no tenant data moved, seeded, migrated, deleted, or exported',
];

const REQUIRED_EXTERNAL_RULES = [
  'external AI/service-client/mTLS/Redis contracts must remain unchanged',
  'external AI services must not call internal Nest TCP services directly',
  'machine mTLS ingest and private Redis contracts remain separate from internal readiness checks',
  'health checks must not expose service-client certificates, bootstrap tokens, Redis credentials, or internal tokens',
];

const REQUIRED_SEQUENCE = [
  '4A-B implement shared health contract types and source-level guardrails only',
  '4A-C implement reports and api-gateway runtime readiness first',
  '4A-D implement topology/alerts/recordings readiness after dependency mapping',
  '4A-E update Kubernetes probes only after runtime endpoints are proven',
  '4A-F add deep tenant-safe readiness evidence',
];

const REQUIRED_OUT_OF_SCOPE = [
  'service source changes in 4A-A',
  'Kubernetes probe changes in 4A-A',
  'production deployment',
  'public ingress',
  'tenant/auth middleware changes',
  'external contract changes',
  'NATS implementation',
  'service mesh implementation',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 4A-A',
  'Objective',
  'TCP-only health is insufficient',
  'Health Model',
  'Future HTTP Path Contract',
  'Future TCP Microservice Command Contract',
  'Service-By-Service Readiness Criteria',
  'Tenant-Safe Readiness Rules',
  'External-Contract-Safe Readiness Rules',
  'Implementation Sequence',
  'Out Of Scope',
  'Rollback Note',
  'Audit Criteria',
  'api-gateway',
  'reports',
  'alerts',
  'recordings',
  'analytics',
  'topology',
  'watchlist',
  'forensics',
  'lpr',
  'operations-ledger',
  'device-identity',
  'runtime-config',
  'tenant-safe readiness',
  'External AI services must not call internal Nest TCP services directly',
  'DB isolation does not replace tenant authorization',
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
];

const PROTECTED_PRODUCTION_PATHS = [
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

const PRODUCTION_MARKERS = ['REPORTS_DATABASE_CONFIG_OPT_IN', 'reports-db-opt-in'];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 4A-A file: ${filePath}`);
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

function requireObjectKeys(result, objectKey, expectedKeys) {
  const actual = result?.[objectKey];
  if (!actual || typeof actual !== 'object' || Array.isArray(actual)) {
    errors.push(`${objectKey} must be an object.`);
    return;
  }
  for (const expectedKey of expectedKeys) {
    if (typeof actual[expectedKey] !== 'string' || actual[expectedKey].trim() === '') {
      errors.push(`${objectKey}.${expectedKey} must be a non-empty string.`);
    }
  }
}

function requireArrayIncludes(result, key, expectedValues) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  for (const expectedValue of expectedValues) {
    if (!actual.includes(expectedValue)) {
      errors.push(`${key} must include ${expectedValue}.`);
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
  for (const entry of readdirSync(path)) {
    const child = join(path, entry);
    const childStat = statSync(child);
    if (childStat.isDirectory()) {
      files.push(...listFiles(child));
    } else if (childStat.isFile()) {
      files.push(child);
    }
  }
  return files;
}

function scanProtectedProductionPaths() {
  for (const protectedPath of PROTECTED_PRODUCTION_PATHS) {
    for (const filePath of listFiles(protectedPath)) {
      const source = readFileSync(filePath, 'utf8');
      scanForbiddenFragments(filePath, source, PRODUCTION_MARKERS);
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireObjectKeys(result, 'healthModel', REQUIRED_HEALTH_MODEL_KEYS);
requireArrayIncludes(result, 'requiredFutureHttpPaths', REQUIRED_HTTP_PATHS);
requireArrayIncludes(result, 'requiredFutureTcpHealthShape', REQUIRED_TCP_COMMANDS);
requireArrayIncludes(result, 'tenantSafetyRules', REQUIRED_TENANT_RULES);
requireArrayIncludes(result, 'externalContractRules', REQUIRED_EXTERNAL_RULES);
requireArrayIncludes(result, 'futureImplementationSequence', REQUIRED_SEQUENCE);
requireArrayIncludes(result, 'explicitlyOutOfScope', REQUIRED_OUT_OF_SCOPE);

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 4A-A health readiness foundation check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 4A-A health readiness foundation check PASSED');
console.log(`- phase: ${result.phase}`);
console.log(`- objective: ${result.objective}`);
console.log('- foundation only: true');
console.log('- runtime behavior changed: false');
console.log('- service source changed: false');
console.log('- deployment changed: false');
console.log('- tenant semantics changed: false');
console.log('- external contracts changed: false');
console.log(`- future HTTP paths: ${result.requiredFutureHttpPaths.join(', ')}`);
console.log(`- future TCP commands: ${result.requiredFutureTcpHealthShape.join(', ')}`);
