#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const CONTRACT_PATH = 'libs/contracts/src/health/health-contract.ts';
const HEALTH_INDEX_PATH = 'libs/contracts/src/health/index.ts';
const CONTRACT_ROOT_INDEX_PATH = 'libs/contracts/src/index.ts';
const ARTIFACT_PATH = 'artifacts/architecture/phase-4a-health-contracts-source-guardrails.json';
const REPORT_PATH = 'docs/architecture/phase-4a-health-contracts-source-guardrails.md';

const REQUIRED_VALUES = {
  phase: '4A-B',
  objective: 'shared-health-contract-types-and-source-level-guardrails',
  sourceContractsOnly: true,
  runtimeBehaviorChanged: false,
  serviceSourceChanged: false,
  deploymentChanged: false,
  liveMutationPerformed: false,
  productionConfigChanged: false,
  tenantSemanticsChanged: false,
  externalContractsChanged: false,
  natsOrServiceMeshAdded: false,
  contractsPackageModified: true,
  newRuntimeEndpointsImplemented: false,
  kubernetesProbeChanged: false,
  tenantAuthMiddlewareChanged: false,
  arbitraryResponseDetailsAllowed: false,
};

const REQUIRED_CONTRACT_FRAGMENTS = [
  "export const HEALTH_LIVE_PATH = '/health/live' as const;",
  "export const HEALTH_READY_PATH = '/health/ready' as const;",
  "export const HEALTH_DEEP_PATH = '/health/deep' as const;",
  "export const HEALTH_LIVE_COMMAND = 'health.live' as const;",
  "export const HEALTH_READY_COMMAND = 'health.ready' as const;",
  "export const HEALTH_DEEP_COMMAND = 'health.deep' as const;",
  "export const HEALTH_SCHEMA_VERSION = 'veyviz.health.v1' as const;",
  "export type HealthCheckKind = 'live' | 'ready' | 'deep';",
  "export type HealthStatus = 'pass' | 'warn' | 'fail';",
  "export type HealthDependencyCriticality = 'required' | 'optional';",
  "export type HealthProbeMode = 'none' | 'synthetic' | 'metadata-only';",
  'export type HealthServiceId =',
  'export type HealthSafeMetadataKey =',
  'export type HealthSafeMetadata = Partial<',
  'Record<HealthSafeMetadataKey, string | number | boolean>',
  'export interface HealthTenantSafety',
  'readonly probeMode: HealthProbeMode;',
  'readonly tenantDataExposed: false;',
  'readonly tenantAuthorizationBypassed: false;',
  'readonly crossTenantVisibilityClaimed: false;',
  'export interface HealthExternalContractSafety',
  'readonly externalContractsChanged: false;',
  'readonly serviceClientSecretsExposed: false;',
  'readonly redisCredentialsExposed: false;',
  'readonly mtlsMaterialExposed: false;',
  'readonly internalTokensExposed: false;',
  'export interface HealthCheckResult',
  'export interface HealthResponse',
  'readonly tenantSafety: HealthTenantSafety;',
  'readonly externalContractSafety: HealthExternalContractSafety;',
  'readonly checks: readonly HealthCheckResult[];',
  'export const HEALTH_HTTP_PATHS =',
  'export const HEALTH_TCP_COMMANDS =',
  'export const HEALTH_SERVICE_IDS =',
];

const REQUIRED_SERVICE_IDS = [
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
];

const REQUIRED_HTTP_PATHS = ['/health/live', '/health/ready', '/health/deep'];
const REQUIRED_TCP_COMMANDS = ['health.live', 'health.ready', 'health.deep'];

const FORBIDDEN_CONTRACT_FRAGMENTS = ['Record<string, unknown>', 'Record<string, any>', ' any'];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 4A-B',
  'Objective',
  'Source-Only Boundary',
  'Exported HTTP Paths',
  'Exported TCP Commands',
  'HealthResponse Contract',
  'HealthTenantSafety Contract',
  'HealthExternalContractSafety Contract',
  'Bounded Safe Metadata Rule',
  'Service ID List',
  'What Is Not Implemented Yet',
  'tenant safety',
  'external contract safety',
  'No runtime health endpoints',
  'No Kubernetes probe changes',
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
    errors.push(`Missing required Phase 4A-B file: ${filePath}`);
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

const contractSource = readRequiredFile(CONTRACT_PATH);
const healthIndexSource = readRequiredFile(HEALTH_INDEX_PATH);
const rootIndexSource = readRequiredFile(CONTRACT_ROOT_INDEX_PATH);
const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

for (const fragment of REQUIRED_CONTRACT_FRAGMENTS) {
  if (!contractSource.includes(fragment)) {
    errors.push(`${CONTRACT_PATH} must include: ${fragment}`);
  }
}

for (const serviceId of REQUIRED_SERVICE_IDS) {
  if (!contractSource.includes(`'${serviceId}'`)) {
    errors.push(`${CONTRACT_PATH} must include service id: ${serviceId}`);
  }
}

if (!healthIndexSource.includes("export * from './health-contract';")) {
  errors.push(`${HEALTH_INDEX_PATH} must export health-contract.`);
}

if (!rootIndexSource.includes("export * from './health';")) {
  errors.push(`${CONTRACT_ROOT_INDEX_PATH} must export ./health.`);
}

scanForbiddenFragments(CONTRACT_PATH, contractSource, FORBIDDEN_CONTRACT_FRAGMENTS);

requireExactValues(result);
requireArrayIncludes(result, 'healthHttpPaths', REQUIRED_HTTP_PATHS);
requireArrayIncludes(result, 'healthTcpCommands', REQUIRED_TCP_COMMANDS);

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(CONTRACT_PATH, contractSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 4A-B health contracts source guardrail check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 4A-B health contracts source guardrail check PASSED');
console.log(`- phase: ${result.phase}`);
console.log(`- objective: ${result.objective}`);
console.log('- source contracts only: true');
console.log('- runtime behavior changed: false');
console.log('- service source changed: false');
console.log('- deployment changed: false');
console.log('- tenant semantics changed: false');
console.log('- external contracts changed: false');
console.log(`- future HTTP paths: ${result.healthHttpPaths.join(', ')}`);
console.log(`- future TCP commands: ${result.healthTcpCommands.join(', ')}`);
