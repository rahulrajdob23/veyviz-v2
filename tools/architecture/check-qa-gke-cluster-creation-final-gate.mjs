#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const ARTIFACT_PATH = 'artifacts/architecture/qa-gke-cluster-creation-final-gate.json';
const REPORT_PATH = 'docs/architecture/qa-gke-cluster-creation-final-gate.md';

const REQUIRED_PHASE = '3K-S-PLAN';
const REQUIRED_PROJECT_ID = 'veyviz-qa';
const REQUIRED_PROJECT_NUMBER = '283484529137';
const EXPECTED_ACCOUNT = 'quadbridgeltd@gmail.com';
const REQUIRED_CLUSTER_NAME = 'veyviz-qa-gke-asia-south1';
const REQUIRED_CLUSTER_MODE = 'autopilot';
const REQUIRED_REGION = 'asia-south1';
const REQUIRED_RELEASE_CHANNEL = 'regular';
const REQUIRED_NETWORK = 'veyviz-qa-vpc';
const REQUIRED_SUBNET = 'veyviz-qa-gke-subnet';
const REQUIRED_NODE_SERVICE_ACCOUNT = 'veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com';
const REQUIRED_POD_RANGE = 'veyviz-qa-gke-pods';
const REQUIRED_SERVICE_RANGE = 'veyviz-qa-gke-services';

const REQUIRED_ARTIFACT_VALUES = {
  phase: REQUIRED_PHASE,
  projectId: REQUIRED_PROJECT_ID,
  projectNumber: REQUIRED_PROJECT_NUMBER,
  expectedAccount: EXPECTED_ACCOUNT,
  planOnly: true,
  clusterCreationApprovedByThisPhase: false,
  gkeClustersCreated: false,
  clusterCredentialsFetched: false,
  kubernetesResourcesCreated: false,
  deploymentPerformed: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  externalContractsChanged: false,
  tenantSemanticsChanged: false,
  natsOrServiceMeshAdded: false,
};

const REQUIRED_CLUSTER_VALUES = {
  name: REQUIRED_CLUSTER_NAME,
  mode: REQUIRED_CLUSTER_MODE,
  region: REQUIRED_REGION,
  releaseChannel: REQUIRED_RELEASE_CHANNEL,
  network: REQUIRED_NETWORK,
  subnetwork: REQUIRED_SUBNET,
  nodeServiceAccount: REQUIRED_NODE_SERVICE_ACCOUNT,
  clusterSecondaryRangeName: REQUIRED_POD_RANGE,
  servicesSecondaryRangeName: REQUIRED_SERVICE_RANGE,
};

const REQUIRED_READY_GATES = [
  'Artifact Registry',
  'node service account',
  'node IAM',
  'VPC',
  'subnet',
  'pod secondary range',
  'service secondary range',
];

const REQUIRED_BLOCKED_GATES = [
  'reports DB secret values',
  'reports and api-gateway images',
  'namespace/KSA/WI',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'No GKE cluster was created',
  'No cluster credentials were fetched',
  'No Kubernetes resource was created',
  'Cluster creation is not approved by this phase',
  'Creating the GKE Autopilot cluster in a later phase can incur ongoing cost',
  'DB isolation does not replace tenant authorization',
  'No external AI/service-client/mTLS/Redis contract change',
];

const MUTATION_COMMAND_FRAGMENTS = [
  'gcloud container clusters create-auto',
  'gcloud container clusters get-credentials',
  'kubectl apply',
  'helm upgrade',
  'terraform apply',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
];

const SECRET_LOOKING_REGEX_PROBE_FRAGMENTS = ['mongodb\\+srv://'];
// Regex probe source marker: mongodb\+srv://

const PRODUCTION_REFERENCE_SCAN_PATHS = [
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

const FORBIDDEN_PRODUCTION_REFERENCE_FRAGMENTS = [
  'REPORTS_DATABASE_CONFIG_OPT_IN',
  'reports-db-opt-in',
];

const errors = [];

function toPosixPath(filePath) {
  return normalize(filePath).split(sep).join('/');
}

function listFiles(path) {
  if (!existsSync(path)) {
    return [];
  }

  const stats = statSync(path);
  if (stats.isFile()) {
    return [path];
  }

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

    const childPath = join(path, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFiles(childPath));
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs|json|ya?ml|env|txt|md|Dockerfile)$/.test(entry.name)) {
      files.push(childPath);
    } else if (entry.name === 'Dockerfile') {
      files.push(childPath);
    }
  }
  return files;
}

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 3K-S final gate file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function readRequiredJson(filePath, label) {
  const source = readRequiredFile(filePath);
  if (!source) {
    return undefined;
  }

  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${label} JSON is invalid at ${filePath}: ${error.message}`);
    return undefined;
  }
}

function requireExactValues(object, expectedValues, label) {
  if (!object) {
    return;
  }

  for (const [key, value] of Object.entries(expectedValues)) {
    if (object[key] !== value) {
      errors.push(`${label} must set ${key}: ${JSON.stringify(value)}.`);
    }
  }
}

function requireReadinessGate(gates, name, status) {
  if (!Array.isArray(gates)) {
    errors.push('readinessGate must be an array.');
    return;
  }

  const gate = gates.find((entry) => entry?.name === name);
  if (!gate) {
    errors.push(`readinessGate must include ${name}.`);
    return;
  }

  if (gate.status !== status) {
    errors.push(`readinessGate ${name} must have status ${status}.`);
  }
}

function scanSecretLookingFragments(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden secret-looking fragment: ${fragment}`);
    }
  }
}

function scanMutationCommands(filePath, source) {
  for (const command of MUTATION_COMMAND_FRAGMENTS) {
    for (const [index, line] of source.split(/\r?\n/).entries()) {
      if (line.includes(command) && !line.includes('NOT EXECUTED') && !line.includes('--help')) {
        errors.push(`${filePath}:${index + 1} contains unmarked mutation command: ${command}`);
      }
    }
  }
}

function scanProductionReferences() {
  for (const guardedPath of PRODUCTION_REFERENCE_SCAN_PATHS) {
    for (const filePath of listFiles(guardedPath)) {
      const posixPath = toPosixPath(filePath);
      const source = readFileSync(filePath, 'utf8');
      for (const fragment of FORBIDDEN_PRODUCTION_REFERENCE_FRAGMENTS) {
        if (source.includes(fragment)) {
          errors.push(`${fragment} must not appear in production/root path: ${posixPath}`);
        }
      }
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readRequiredJson(ARTIFACT_PATH, 'Phase 3K-S QA GKE final gate');

requireExactValues(result, REQUIRED_ARTIFACT_VALUES, 'Phase 3K-S QA GKE final gate');
requireExactValues(result?.futureCluster, REQUIRED_CLUSTER_VALUES, 'futureCluster');

for (const gateName of REQUIRED_READY_GATES) {
  requireReadinessGate(result?.readinessGate, gateName, 'ready');
}

for (const gateName of REQUIRED_BLOCKED_GATES) {
  requireReadinessGate(result?.readinessGate, gateName, 'blocked/deferred');
}

if (result?.gcloudHelpSecondaryRangeFlagCheck?.clusterSecondaryRangeNameFlagPresent !== true) {
  errors.push('gcloudHelpSecondaryRangeFlagCheck must confirm cluster secondary range flag.');
}

if (result?.gcloudHelpSecondaryRangeFlagCheck?.servicesSecondaryRangeNameFlagPresent !== true) {
  errors.push('gcloudHelpSecondaryRangeFlagCheck must confirm services secondary range flag.');
}

if (!String(result?.futureClusterCommand ?? '').includes('NOT EXECUTED')) {
  errors.push('futureClusterCommand must be marked NOT EXECUTED.');
}

if (!String(result?.futureClusterCommand ?? '').includes('gcloud container clusters create-auto')) {
  errors.push('futureClusterCommand must include the future cluster creation command.');
}

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

scanSecretLookingFragments(ARTIFACT_PATH, artifactSource);
scanSecretLookingFragments(REPORT_PATH, reportSource);
scanMutationCommands(ARTIFACT_PATH, artifactSource);
scanMutationCommands(REPORT_PATH, reportSource);
scanProductionReferences();

if (errors.length) {
  console.error('QA GKE cluster creation final gate check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA GKE cluster creation final gate check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- project number: ${REQUIRED_PROJECT_NUMBER}`);
console.log(`- expected account: ${EXPECTED_ACCOUNT}`);
console.log(`- phase: ${REQUIRED_PHASE}`);
console.log(`- plan only: ${String(result.planOnly)}`);
console.log(
  `- cluster creation approved by this phase: ${String(result.clusterCreationApprovedByThisPhase)}`,
);
console.log(`- GKE cluster count: ${String(result.gkeClusterCount)}`);
console.log(`- future cluster: ${REQUIRED_CLUSTER_NAME}`);
console.log(`- future node service account: ${REQUIRED_NODE_SERVICE_ACCOUNT}`);
console.log(`- future network/subnet: ${REQUIRED_NETWORK}/${REQUIRED_SUBNET}`);
console.log(`- runtime blockers: ${REQUIRED_BLOCKED_GATES.join(', ')}`);
console.log('- production path scan passed: yes');
