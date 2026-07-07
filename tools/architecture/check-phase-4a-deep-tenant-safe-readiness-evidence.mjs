#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-4a-deep-tenant-safe-readiness-evidence.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-4a-deep-tenant-safe-readiness-evidence.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '4A-F',
  objective: 'deep-tenant-safe-readiness-evidence-and-health-track-closure-prep',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  liveMutationPerformed: false,
  evidenceScope: 'qa-health-readiness-final-evidence',
  tenantDataQueried: false,
  tenantDataPrinted: false,
  tenantAuthorizationBypassed: false,
  crossTenantVisibilityClaimed: false,
  tenantSemanticsChanged: false,
  secretValuesPrinted: false,
  mongoUriPrinted: false,
  redisUrlPrinted: false,
  serviceClientMaterialPrinted: false,
  mtlsMaterialPrinted: false,
  externalContractsChanged: false,
  externalAiDirectInternalTcpContractCreated: false,
  publicIngressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  deploymentManifestChanged: false,
  imageChanged: false,
  dbMutationPerformed: false,
  secretMutationPerformed: false,
  iamMutationPerformed: false,
  natsOrServiceMeshAdded: false,
  phase4aClosureReady: true,
};

const REQUIRED_API_GATEWAY_HEALTH = {
  apiHealthCompatibilityStatus: 200,
  liveStatus: 200,
  readyStatus: 200,
  deepStatus: 200,
};

const REQUIRED_PROBE_EVIDENCE = {
  apiGatewayLivenessPath: '/health/live',
  apiGatewayReadinessPath: '/health/ready',
  reportsLivenessCommand: 'health.live',
  reportsReadinessCommand: 'health.ready',
  topologyLivenessCommand: 'health.live',
  topologyReadinessCommand: 'health.ready',
  alertsLivenessCommand: 'health.live',
  alertsReadinessCommand: 'health.ready',
  recordingsLivenessCommand: 'health.live',
  recordingsReadinessCommand: 'health.ready',
};

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 4A-F',
  'deep-tenant-safe-readiness-evidence-and-health-track-closure-prep',
  'qa-health-readiness-final-evidence',
  'Live Target',
  'API Gateway Health Results',
  'Reports Health Results',
  'Topology Health Results',
  'Alerts Health Results',
  'Recordings Health Results',
  'Kubernetes Probe Evidence',
  'Tenant Safety Evidence',
  'External Contract Safety Evidence',
  'Secret And Log Safety Evidence',
  'What Was Not Changed',
  'Closure Readiness Statement',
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
const HEALTH_KEYS = [
  'reportsTcpHealth',
  'topologyTcpHealth',
  'alertsTcpHealth',
  'recordingsTcpHealth',
];
const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 4A-F file: ${filePath}`);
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

function requireExactValues(result, values, prefix = '') {
  if (!result) return;
  for (const [key, expected] of Object.entries(values)) {
    if (result[key] !== expected) {
      errors.push(`${prefix}${key} must be ${JSON.stringify(expected)}.`);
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

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result, REQUIRED_VALUES);
requireExactValues(result?.apiGatewayHealth, REQUIRED_API_GATEWAY_HEALTH, 'apiGatewayHealth.');
requireExactValues(
  result?.kubernetesProbeEvidence,
  REQUIRED_PROBE_EVIDENCE,
  'kubernetesProbeEvidence.',
);
for (const key of HEALTH_KEYS) requireHealth(result, key);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 4A-F deep tenant-safe readiness evidence check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 4A-F deep tenant-safe readiness evidence passed.');
