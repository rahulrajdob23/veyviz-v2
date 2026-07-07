#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const ARTIFACT_PATH = 'artifacts/architecture/qa-network-subnet-creation-result.json';
const REPORT_PATH = 'docs/architecture/qa-network-subnet-creation-result.md';

const REQUIRED_PROJECT_ID = 'veyviz-qa';
const EXPECTED_ACCOUNT = 'quadbridgeltd@gmail.com';
const REQUIRED_MUTATION_SCOPE = 'create-dedicated-qa-vpc-and-gke-subnet-only';
const REQUIRED_NETWORK = 'veyviz-qa-vpc';
const REQUIRED_SUBNET = 'veyviz-qa-gke-subnet';
const REQUIRED_REGION = 'asia-south1';
const REQUIRED_NETWORK_MODE = 'custom';
const REQUIRED_PRIMARY_RANGE = '10.50.0.0/20';
const REQUIRED_PODS_RANGE_NAME = 'veyviz-qa-gke-pods';
const REQUIRED_PODS_RANGE = '10.52.0.0/16';
const REQUIRED_SERVICES_RANGE_NAME = 'veyviz-qa-gke-services';
const REQUIRED_SERVICES_RANGE = '10.53.0.0/20';

const REQUIRED_VALUES = {
  phase: '3K-J',
  projectId: REQUIRED_PROJECT_ID,
  expectedAccount: EXPECTED_ACCOUNT,
  mutationScope: REQUIRED_MUTATION_SCOPE,
  networkRequested: REQUIRED_NETWORK,
  subnetRequested: REQUIRED_SUBNET,
  region: REQUIRED_REGION,
  networkMode: REQUIRED_NETWORK_MODE,
  primarySubnetRange: REQUIRED_PRIMARY_RANGE,
  rangeCollisionDetected: false,
  networkExistsAfter: true,
  subnetExistsAfter: true,
  secondaryRangesExistAfter: true,
  firewallRulesChanged: false,
  defaultNetworkChanged: false,
  defaultFirewallRulesChanged: false,
  reservedAddressesCreated: false,
  routersCreated: false,
  natCreated: false,
  gkeClustersCreated: false,
  kubernetesResourcesCreated: false,
  workloadIdentityBindingsCreated: false,
  deploymentPerformed: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  externalContractsChanged: false,
  tenantSemanticsChanged: false,
  natsOrServiceMeshAdded: false,
};

const REQUIRED_REPORT_FRAGMENTS = [
  'Range collision check passed',
  'No firewall rule changed',
  'Default network was not modified',
  'Default firewall rules were not modified',
  'No reserved address was created',
  'No Cloud Router or NAT was created',
  'No GKE cluster was created',
  'No Kubernetes resource was created',
  'No Workload Identity binding was created',
  'No deploy/apply occurred',
  'No production config changed',
  'No service source changed',
  'No external contract changed',
  'Tenant authorization remains unchanged',
];

const FORBIDDEN_MUTATION_COMMAND_FRAGMENTS = [
  'gcloud compute firewall-rules create',
  'gcloud compute firewall-rules delete',
  'gcloud compute addresses create',
  'gcloud compute routers create',
  'gcloud compute routers nats create',
  'gcloud container clusters create',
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
];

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
    errors.push(`Missing required Phase 3K-J QA network subnet result file: ${filePath}`);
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

function requireSecondaryRanges(plan) {
  const ranges = plan?.secondaryRangesRequested;
  if (!ranges || typeof ranges !== 'object') {
    errors.push('secondaryRangesRequested must be an object.');
    return;
  }

  if (ranges[REQUIRED_PODS_RANGE_NAME] !== REQUIRED_PODS_RANGE) {
    errors.push(
      `secondaryRangesRequested.${REQUIRED_PODS_RANGE_NAME} must be ${REQUIRED_PODS_RANGE}.`,
    );
  }
  if (ranges[REQUIRED_SERVICES_RANGE_NAME] !== REQUIRED_SERVICES_RANGE) {
    errors.push(
      `secondaryRangesRequested.${REQUIRED_SERVICES_RANGE_NAME} must be ${REQUIRED_SERVICES_RANGE}.`,
    );
  }

  const afterRanges = plan?.subnetAfter?.secondaryRanges;
  if (afterRanges?.[REQUIRED_PODS_RANGE_NAME] !== REQUIRED_PODS_RANGE) {
    errors.push(`subnetAfter.secondaryRanges.${REQUIRED_PODS_RANGE_NAME} must exist.`);
  }
  if (afterRanges?.[REQUIRED_SERVICES_RANGE_NAME] !== REQUIRED_SERVICES_RANGE) {
    errors.push(`subnetAfter.secondaryRanges.${REQUIRED_SERVICES_RANGE_NAME} must exist.`);
  }
}

function scanForbiddenMutationCommands(filePath, source) {
  for (const command of FORBIDDEN_MUTATION_COMMAND_FRAGMENTS) {
    if (source.includes(command)) {
      errors.push(`${filePath} contains forbidden adjacent mutation command: ${command}`);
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
const plan = readRequiredJson(ARTIFACT_PATH, 'Phase 3K-J QA network subnet result');

requireExactValues(plan, REQUIRED_VALUES, 'Phase 3K-J QA network subnet result');
requireSecondaryRanges(plan);

if (
  !Array.isArray(plan?.resourceTypesCreated) ||
  !plan.resourceTypesCreated.includes('vpc-network')
) {
  errors.push('resourceTypesCreated must include vpc-network.');
}
if (!Array.isArray(plan?.resourceTypesCreated) || !plan.resourceTypesCreated.includes('subnet')) {
  errors.push('resourceTypesCreated must include subnet.');
}
if (plan?.networkAfter?.mode !== REQUIRED_NETWORK_MODE) {
  errors.push('networkAfter.mode must be custom.');
}
if (plan?.subnetAfter?.primaryRange !== REQUIRED_PRIMARY_RANGE) {
  errors.push(`subnetAfter.primaryRange must be ${REQUIRED_PRIMARY_RANGE}.`);
}

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

scanForbiddenMutationCommands(ARTIFACT_PATH, artifactSource);
scanForbiddenMutationCommands(REPORT_PATH, reportSource);
scanSecretLookingFragments(ARTIFACT_PATH, artifactSource);
scanSecretLookingFragments(REPORT_PATH, reportSource);
scanProductionReferences();

if (errors.length) {
  console.error('QA network subnet creation result check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA network subnet creation result check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- expected account: ${EXPECTED_ACCOUNT}`);
console.log(`- mutation scope: ${REQUIRED_MUTATION_SCOPE}`);
console.log(`- network: ${REQUIRED_NETWORK}`);
console.log(`- subnet: ${REQUIRED_SUBNET}`);
console.log(`- region: ${REQUIRED_REGION}`);
console.log(`- primary range: ${REQUIRED_PRIMARY_RANGE}`);
console.log(`- pod secondary range: ${REQUIRED_PODS_RANGE_NAME}=${REQUIRED_PODS_RANGE}`);
console.log(
  `- service secondary range: ${REQUIRED_SERVICES_RANGE_NAME}=${REQUIRED_SERVICES_RANGE}`,
);
console.log('- firewall rules changed: false');
console.log('- GKE clusters created: false');
console.log('- deployment performed: false');
console.log('- production path scan passed: yes');
