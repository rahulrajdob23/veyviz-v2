#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const ARTIFACT_PATH = 'artifacts/architecture/qa-standard-gke-bootstrap-result.json';
const REPORT_PATH = 'docs/architecture/qa-standard-gke-bootstrap-result.md';

const REQUIRED_PHASE = '3K-U-STD';
const REQUIRED_PROJECT_ID = 'veyviz-qa';
const REQUIRED_PROJECT_NUMBER = '283484529137';
const EXPECTED_ACCOUNT = 'quadbridgeltd@gmail.com';
const REQUIRED_CLUSTER_NAME = 'veyviz-qa-gke-asia-south1';
const REQUIRED_REGION = 'asia-south1';
const REQUIRED_NODE_LOCATION = 'asia-south1-a';
const REQUIRED_NETWORK = 'veyviz-qa-vpc';
const REQUIRED_SUBNET = 'veyviz-qa-gke-subnet';
const REQUIRED_NODE_SERVICE_ACCOUNT = 'veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com';
const REQUIRED_WORKLOAD_POOL = 'veyviz-qa.svc.id.goog';
const REQUIRED_NAMESPACE = 'veyviz-qa';
const REQUIRED_KSAS = [
  'reports-service',
  'api-gateway',
  'qa-validation-runner',
  'qa-db-migration-runner',
];
const REQUIRED_IMAGES = ['reports', 'api-gateway'];

const REQUIRED_ARTIFACT_VALUES = {
  phase: REQUIRED_PHASE,
  projectId: REQUIRED_PROJECT_ID,
  projectNumber: REQUIRED_PROJECT_NUMBER,
  expectedAccount: EXPECTED_ACCOUNT,
  activeAccountObserved: EXPECTED_ACCOUNT,
  activeProjectObserved: REQUIRED_PROJECT_ID,
  operatorCostAndInfrastructureApprovalCaptured: true,
  clusterExistedBefore: false,
  clusterCreateCommandExecuted: true,
  clusterCredentialsFetched: true,
  kubectlContextVerifiedSafe: true,
  workloadIdentityBindingsApplied: true,
  ksaAnnotationsApplied: true,
  workloadsDeployed: false,
  applicationServicesCreated: false,
  ingressCreated: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  externalContractsChanged: false,
  tenantSemanticsChanged: false,
  natsOrServiceMeshAdded: false,
};

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 3K-U-STD',
  'Standard GKE',
  'not Autopilot',
  'quadbridgeltd@gmail.com',
  'veyviz-qa',
  'veyviz-qa-gke-asia-south1',
  'e2-standard-2',
  'asia-south1-a',
  'Workload Identity',
  'reports-service',
  'api-gateway',
  'sha256:c0f63b764d776a4514c9a87ccf75b73afcdaf3965d0bba8f931f8c6f2962287d',
  'sha256:88575c4f22f56ef93138b1dffaba2de856a65a6dce523b84785c6146b06aa75d',
  'No application workload Deployment was created',
  'No application Service was created',
  'No Ingress was created',
  'No production config changed',
  'No service source changed',
  'No external AI/service-client/mTLS/Redis contract changed',
  'No tenant authorization or tenant semantics changed',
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
    errors.push(`Missing required QA Standard GKE bootstrap file: ${filePath}`);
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

function requireCluster(result) {
  const cluster = result?.cluster;
  if (!cluster) {
    errors.push('cluster must be present.');
    return;
  }

  const expectedClusterValues = {
    name: REQUIRED_CLUSTER_NAME,
    mode: 'standard',
    region: REQUIRED_REGION,
    releaseChannel: 'regular',
    network: REQUIRED_NETWORK,
    subnetwork: REQUIRED_SUBNET,
    nodeServiceAccount: REQUIRED_NODE_SERVICE_ACCOUNT,
    machineType: 'e2-standard-2',
    numNodesPerLocation: 1,
    workloadPool: REQUIRED_WORKLOAD_POOL,
    workloadMetadata: 'GKE_METADATA',
    createdByThisPhase: true,
    existsAfter: true,
    status: 'RUNNING',
    autopilotEnabled: false,
    useIpAliases: true,
  };

  requireExactValues(cluster, expectedClusterValues, 'cluster');

  if (
    !Array.isArray(cluster.nodeLocations) ||
    !cluster.nodeLocations.includes(REQUIRED_NODE_LOCATION)
  ) {
    errors.push(`cluster.nodeLocations must include ${REQUIRED_NODE_LOCATION}.`);
  }

  for (const key of ['actualPodSecondaryRange', 'actualPodCidr', 'actualServiceCidr']) {
    if (!cluster[key]) {
      errors.push(`cluster.${key} must be recorded.`);
    }
  }
}

function requireNamespaceAndKsas(result) {
  if (result?.namespace?.name !== REQUIRED_NAMESPACE) {
    errors.push(`namespace.name must be ${REQUIRED_NAMESPACE}.`);
  }
  if (result?.namespace?.createdOrVerified !== true) {
    errors.push('namespace.createdOrVerified must be true.');
  }

  if (!Array.isArray(result?.kubernetesServiceAccounts)) {
    errors.push('kubernetesServiceAccounts must be an array.');
    return;
  }

  for (const ksa of REQUIRED_KSAS) {
    if (!result.kubernetesServiceAccounts.includes(ksa)) {
      errors.push(`kubernetesServiceAccounts must include ${ksa}.`);
    }
  }

  if (!Array.isArray(result?.workloadIdentityMappings)) {
    errors.push('workloadIdentityMappings must be an array.');
    return;
  }

  for (const ksa of REQUIRED_KSAS) {
    const mapping = result.workloadIdentityMappings.find(
      (item) => item?.kubernetesServiceAccount === ksa,
    );
    if (!mapping) {
      errors.push(`workloadIdentityMappings must include ${ksa}.`);
      continue;
    }
    if (mapping.namespace !== REQUIRED_NAMESPACE) {
      errors.push(`${ksa} mapping namespace must be ${REQUIRED_NAMESPACE}.`);
    }
    if (
      !String(mapping.googleServiceAccount ?? '').endsWith('@veyviz-qa.iam.gserviceaccount.com')
    ) {
      errors.push(`${ksa} mapping must use a veyviz-qa Google service account.`);
    }
    if (!String(mapping.member ?? '').includes(`veyviz-qa.svc.id.goog[veyviz-qa/${ksa}]`)) {
      errors.push(`${ksa} mapping member must match the QA Workload Identity member.`);
    }
  }
}

function requireImages(result) {
  if (!Array.isArray(result?.images)) {
    errors.push('images must be an array.');
    return;
  }

  for (const imageName of REQUIRED_IMAGES) {
    const image = result.images.find((item) => item?.name === imageName);
    if (!image) {
      errors.push(`images must include ${imageName}.`);
      continue;
    }
    if (!String(image.tag ?? '').startsWith('qa-')) {
      errors.push(`${imageName} tag must start with qa-.`);
    }
    if (image.tag === 'latest' || String(image.uri ?? '').endsWith(':latest')) {
      errors.push(`${imageName} must not use latest.`);
    }
    if (!String(image.digest ?? '').startsWith('sha256:')) {
      errors.push(`${imageName} digest must be recorded.`);
    }
    if (
      !String(image.uri ?? '').startsWith(
        `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/${imageName}:qa-`,
      )
    ) {
      errors.push(`${imageName} URI must use the QA Artifact Registry repository.`);
    }
  }
}

function scanSecretLookingFragments(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden secret-looking fragment: ${fragment}`);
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
const result = readRequiredJson(ARTIFACT_PATH, 'Phase 3K-U-STD QA Standard GKE bootstrap');

requireExactValues(result, REQUIRED_ARTIFACT_VALUES, 'Phase 3K-U-STD QA Standard GKE bootstrap');
requireCluster(result);
requireNamespaceAndKsas(result);
requireImages(result);

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

scanSecretLookingFragments(ARTIFACT_PATH, artifactSource);
scanSecretLookingFragments(REPORT_PATH, reportSource);
scanProductionReferences();

if (errors.length) {
  console.error('QA Standard GKE bootstrap check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA Standard GKE bootstrap check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- project number: ${REQUIRED_PROJECT_NUMBER}`);
console.log(`- expected account: ${EXPECTED_ACCOUNT}`);
console.log(`- phase: ${REQUIRED_PHASE}`);
console.log(`- cluster mode: ${result.cluster.mode}`);
console.log(`- cluster: ${result.cluster.name}`);
console.log(`- node location: ${result.cluster.nodeLocations.join(',')}`);
console.log(`- namespace: ${result.namespace.name}`);
console.log(`- images: ${result.images.map((image) => image.name).join(',')}`);
console.log('- production path scan passed: yes');
