#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-4a-qa-kubernetes-probe-update-result.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-4a-qa-kubernetes-probe-update-result.md';
const INVENTORY_JSON_PATH =
  args.get('--inventory-json') ?? 'artifacts/architecture/latest/architecture-inventory.json';
const INVENTORY_MD_PATH =
  args.get('--inventory-md') ?? 'artifacts/architecture/latest/architecture-inventory.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '4A-E-B',
  objective: 'qa-kubernetes-probe-update-for-api-gateway-and-reports',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  liveMutationPerformed: true,
  mutationScope: 'qa-api-gateway-and-reports-probe-update-only',
  apiGatewayProbeChanged: true,
  apiGatewayLivenessPath: '/health/live',
  apiGatewayReadinessPath: '/health/ready',
  apiGatewayProbePort: 3001,
  reportsProbeChanged: true,
  reportsLivenessCommand: 'health.live',
  reportsReadinessCommand: 'health.ready',
  reportsExecProbePreflightPassed: true,
  reportsExecProbeUsesRootRxjs: false,
  reportsExecProbeUsesObservableSubscribe: true,
  reportsExecProbeRequiresNestMicroservicesOnly: true,
  reportsRootRxjsResolvable: false,
  reportsMicroservicesResolvable: true,
  reportsReadinessTcpSocketRemoved: true,
  noProxyUsedForExecOnly: true,
  proxyConfigChanged: false,
  apiGatewayPatchedAfterReportsPreflight: true,
  apiGatewayRolloutReady: true,
  reportsRolloutReady: true,
  imagesChanged: false,
  serviceSourceChanged: false,
  deploymentManifestChanged: false,
  ingressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  serviceExposureChanged: false,
  productionConfigChanged: false,
  tenantSemanticsChanged: false,
  externalContractsChanged: false,
  natsOrServiceMeshAdded: false,
  topologyAlertsRecordingsTouched: false,
  rollbackPerformed: false,
  secretValuesPrinted: false,
  tenantDataQueried: false,
};

const REQUIRED_SERVICES = ['api-gateway', 'reports'];
const REQUIRED_PATCH_ORDER = ['reports-service', 'api-gateway'];
const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 4A-E-B',
  'qa-kubernetes-probe-update-for-api-gateway-and-reports',
  'qa-api-gateway-and-reports-probe-update-only',
  'deployment/reports-service',
  'deployment/api-gateway',
  'NO_PROXY=*',
  'No kube config or system proxy setting was changed',
  'Observable.subscribe',
  'do not import root `rxjs`',
  '@nestjs/microservices',
  'Root `rxjs` resolvable: false',
  'health.live',
  'health.ready',
  '/health/live',
  '/health/ready',
  '/api/health',
  '/health/deep',
  'reports-db-opt-in-config-present',
  'Tenant Safety',
  'External Contract Safety',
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
const STALE_TEMP_PROBE_PATCH_MARKERS = [
  'tmp/phase-4a-e-b-reports-probe-patch',
  'tmp\\phase-4a-e-b-reports-probe-patch',
  'phase-4a-e-b-reports-probe-patch.yaml',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 4A-E-B file: ${filePath}`);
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
  const actualSorted = [...actual].sort();
  const expectedSorted = [...expectedValues].sort();
  if (JSON.stringify(actualSorted) !== JSON.stringify(expectedSorted)) {
    errors.push(`${key} must contain exactly: ${expectedValues.join(', ')}.`);
  }
}

function requireOrderedArray(result, key, expectedValues) {
  const actual = result?.[key];
  if (!Array.isArray(actual) || JSON.stringify(actual) !== JSON.stringify(expectedValues)) {
    errors.push(`${key} must be ordered as: ${expectedValues.join(' -> ')}.`);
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
    for (const filePath of listFiles(join(PROTECTED_ROOT, protectedPath))) {
      const source = readFileSync(filePath, 'utf8');
      scanForbiddenFragments(filePath, source, PRODUCTION_MARKERS);
    }
  }
}

function requireApiHealth(result) {
  const health = result?.apiGatewayHealth;
  if (!health) {
    errors.push('apiGatewayHealth must be present.');
    return;
  }
  for (const key of ['apiHealthCompatibilityStatus', 'liveStatus', 'readyStatus', 'deepStatus']) {
    if (health[key] !== 200) {
      errors.push(`apiGatewayHealth.${key} must be 200.`);
    }
  }
}

function requireReportsHealth(result) {
  const health = result?.reportsTcpHealth;
  if (!health) {
    errors.push('reportsTcpHealth must be present.');
    return;
  }
  if (health.liveStatus !== 'pass') errors.push('reportsTcpHealth.liveStatus must be pass.');
  if (health.readyStatus !== 'pass') errors.push('reportsTcpHealth.readyStatus must be pass.');
  if (!['pass', 'warn'].includes(health.deepStatus)) {
    errors.push('reportsTcpHealth.deepStatus must be pass or warn.');
  }
  if (health.databaseConfigReasonCode !== 'reports-db-opt-in-config-present') {
    errors.push(
      'reportsTcpHealth.databaseConfigReasonCode must be reports-db-opt-in-config-present.',
    );
  }
  if (health.tenantSafetyFalseFieldsPresent !== true) {
    errors.push('reportsTcpHealth.tenantSafetyFalseFieldsPresent must be true.');
  }
  if (health.externalContractSafetyFalseFieldsPresent !== true) {
    errors.push('reportsTcpHealth.externalContractSafetyFalseFieldsPresent must be true.');
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const inventoryJsonSource = readRequiredFile(INVENTORY_JSON_PATH);
const inventoryMdSource = readRequiredFile(INVENTORY_MD_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireExactArray(result, 'servicesPatched', REQUIRED_SERVICES);
requireOrderedArray(result, 'patchOrder', REQUIRED_PATCH_ORDER);
requireApiHealth(result);
requireReportsHealth(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(INVENTORY_JSON_PATH, inventoryJsonSource, STALE_TEMP_PROBE_PATCH_MARKERS);
scanForbiddenFragments(INVENTORY_MD_PATH, inventoryMdSource, STALE_TEMP_PROBE_PATCH_MARKERS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 4A-E-B QA Kubernetes probe update check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 4A-E-B QA Kubernetes probe update evidence passed.');
