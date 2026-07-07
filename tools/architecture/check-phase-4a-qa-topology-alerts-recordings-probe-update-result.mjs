#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-4a-qa-topology-alerts-recordings-probe-update-result.json';
const REPORT_PATH =
  args.get('--report') ??
  'docs/architecture/phase-4a-qa-topology-alerts-recordings-probe-update-result.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '4A-E-D',
  objective: 'qa-kubernetes-probe-update-for-topology-alerts-recordings',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  liveMutationPerformed: true,
  mutationScope: 'qa-topology-alerts-recordings-probe-update-only',
  topologyProbeChanged: true,
  alertsProbeChanged: true,
  recordingsProbeChanged: true,
  probeKind: 'exec',
  probeLivenessCommand: 'health.live',
  probeReadinessCommand: 'health.ready',
  probeUsesRootRxjs: false,
  probeUsesObservableSubscribe: true,
  probeRequiresNestMicroservicesOnly: true,
  probePreflightPassed: true,
  topologyRolloutReady: true,
  alertsRolloutReady: true,
  recordingsRolloutReady: true,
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
  apiGatewayTouched: false,
  reportsTouched: false,
  topologyHealthRedisTouched: false,
  secretValuesPrinted: false,
  tenantDataQueried: false,
  rollbackPerformed: false,
};

const REQUIRED_LOGICAL_SERVICES = ['topology', 'alerts', 'recordings'];
const REQUIRED_DEPLOYMENTS = ['topology-service', 'alerts-service', 'recordings-service'];
const REQUIRED_PATCH_ORDER = ['topology-service', 'alerts-service', 'recordings-service'];
const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 4A-E-D',
  'qa-kubernetes-probe-update-for-topology-alerts-recordings',
  'qa-topology-alerts-recordings-probe-update-only',
  'deployment/topology-service',
  'deployment/alerts-service',
  'deployment/recordings-service',
  '@nestjs/microservices',
  'Observable.subscribe',
  'root `rxjs`',
  'health.live',
  'health.ready',
  'health.deep',
  'ClusterIP-only',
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
  'redis://',
  'rediss://',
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
    errors.push(`Missing required Phase 4A-E-D file: ${filePath}`);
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

function requireServiceTypes(result) {
  for (const service of REQUIRED_DEPLOYMENTS) {
    if (result?.serviceTypes?.[service] !== 'ClusterIP') {
      errors.push(`serviceTypes.${service} must be ClusterIP.`);
    }
  }
}

function requireHealth(result, key) {
  const health = result?.[key];
  if (!health) {
    errors.push(`${key} must be present.`);
    return;
  }
  if (health.liveStatus !== 'pass') errors.push(`${key}.liveStatus must be pass.`);
  if (health.readyStatus !== 'pass') errors.push(`${key}.readyStatus must be pass.`);
  if (!['pass', 'warn'].includes(health.deepStatus)) {
    errors.push(`${key}.deepStatus must be pass or warn.`);
  }
  if (health.tenantSafetyFalseFieldsPresent !== true) {
    errors.push(`${key}.tenantSafetyFalseFieldsPresent must be true.`);
  }
  if (health.externalContractSafetyFalseFieldsPresent !== true) {
    errors.push(`${key}.externalContractSafetyFalseFieldsPresent must be true.`);
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireExactArray(result, 'servicesPatched', REQUIRED_LOGICAL_SERVICES);
requireExactArray(result, 'deploymentsPatched', REQUIRED_DEPLOYMENTS);
requireOrderedArray(result, 'patchOrder', REQUIRED_PATCH_ORDER);
requireExactArray(result, 'probePreflightDeployments', REQUIRED_DEPLOYMENTS);
requireServiceTypes(result);
requireHealth(result, 'topologyTcpHealth');
requireHealth(result, 'alertsTcpHealth');
requireHealth(result, 'recordingsTcpHealth');
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 4A-E-D QA topology alerts recordings probe update check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 4A-E-D QA topology alerts recordings probe update evidence passed.');
