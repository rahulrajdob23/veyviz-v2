#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const ARTIFACT_PATH = 'artifacts/architecture/qa-gke-autopilot-cluster-plan.json';
const REPORT_PATH = 'docs/architecture/qa-gke-autopilot-cluster-plan.md';

const REQUIRED_PROJECT_ID = 'veyviz-qa';
const EXPECTED_ACCOUNT = 'quadbridgeltd@gmail.com';
const REQUIRED_NETWORK_STRATEGY = 'dedicated-custom-mode-qa-vpc-before-production-like-validation';
const REQUIRED_CLUSTER_NAME = 'veyviz-qa-gke-asia-south1';
const REQUIRED_REGION = 'asia-south1';
const REQUIRED_NAMESPACE = 'veyviz-qa';

const REQUIRED_VALUES = {
  phase: '3K-I-PLAN',
  projectId: REQUIRED_PROJECT_ID,
  expectedAccount: EXPECTED_ACCOUNT,
  planOnly: true,
  resourcesCreated: false,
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

const REQUIRED_CLUSTER_VALUES = {
  name: REQUIRED_CLUSTER_NAME,
  mode: 'autopilot',
  region: REQUIRED_REGION,
  releaseChannel: 'regular',
  namespace: REQUIRED_NAMESPACE,
  workloadIdentityFederationRequired: true,
  logging: 'enabled',
  monitoring: 'enabled',
};

const REQUIRED_NETWORK_DEPENDENCY_VALUES = {
  recommendedStrategy: REQUIRED_NETWORK_STRATEGY,
  networkCreated: false,
  subnetCreated: false,
  defaultVpcTemporaryUseRequiresExplicitException: true,
};

const REQUIRED_KUBERNETES_SERVICE_ACCOUNTS = [
  'reports-service',
  'api-gateway',
  'qa-validation-runner',
  'qa-db-migration-runner',
];

const REQUIRED_WORKLOAD_IDENTITY_MAPPINGS = [
  {
    namespace: REQUIRED_NAMESPACE,
    kubernetesServiceAccount: 'reports-service',
    googleServiceAccount: 'veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com',
    executed: false,
  },
  {
    namespace: REQUIRED_NAMESPACE,
    kubernetesServiceAccount: 'api-gateway',
    googleServiceAccount: 'veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com',
    executed: false,
  },
  {
    namespace: REQUIRED_NAMESPACE,
    kubernetesServiceAccount: 'qa-validation-runner',
    googleServiceAccount: 'veyviz-qa-validation-runner@veyviz-qa.iam.gserviceaccount.com',
    executed: false,
  },
  {
    namespace: REQUIRED_NAMESPACE,
    kubernetesServiceAccount: 'qa-db-migration-runner',
    googleServiceAccount: 'veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com',
    executed: false,
  },
];

const REQUIRED_PRECONDITIONS = [
  'network strategy approved',
  'dedicated QA VPC/subnet created or temporary default VPC exception explicitly approved',
  'subnet secondary ranges decided',
  'namespace/KSA plan approved',
  'Workload Identity mapping plan approved',
  'image build/tagging plan approved',
  'reports DB connection plan approved or deferred explicitly',
  'secret-value operator runbook approved',
  'kubectl context safety gate approved',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'No GKE cluster was created',
  'No namespace was created',
  'No Kubernetes ServiceAccount was created',
  'No Workload Identity binding was created',
  'No deploy/apply occurred',
  'Autopilot is default for QA',
  'QA GKE cluster creation must wait',
  'No external AI/service-client/mTLS/Redis contract changes',
  'DB isolation does not replace tenant authorization',
];

const MUTATION_COMMAND_FRAGMENTS = [
  'gcloud container clusters create',
  'gcloud container clusters create-auto',
  'kubectl create namespace',
  'kubectl create serviceaccount',
  'kubectl annotate serviceaccount',
  'gcloud iam service-accounts add-iam-policy-binding',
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
    errors.push(`Missing required Phase 3K-I QA GKE Autopilot cluster plan file: ${filePath}`);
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

function requireArrayIncludes(array, expectedValue, label) {
  if (!Array.isArray(array)) {
    errors.push(`${label} must be an array.`);
    return;
  }

  if (!array.includes(expectedValue)) {
    errors.push(`${label} must include ${expectedValue}.`);
  }
}

function requireRequiredArrays(plan) {
  for (const account of REQUIRED_KUBERNETES_SERVICE_ACCOUNTS) {
    requireArrayIncludes(
      plan?.plannedKubernetesServiceAccounts,
      account,
      'plannedKubernetesServiceAccounts',
    );
  }

  for (const precondition of REQUIRED_PRECONDITIONS) {
    requireArrayIncludes(
      plan?.preconditionsBeforeClusterCreation,
      precondition,
      'preconditionsBeforeClusterCreation',
    );
  }
}

function mappingKey(mapping) {
  return [
    mapping?.namespace,
    mapping?.kubernetesServiceAccount,
    mapping?.googleServiceAccount,
    String(mapping?.executed),
  ].join('|');
}

function requireWorkloadIdentityMappings(plan) {
  if (!Array.isArray(plan?.plannedWorkloadIdentityMappings)) {
    errors.push('plannedWorkloadIdentityMappings must be an array.');
    return;
  }

  const observedMappings = new Set(plan.plannedWorkloadIdentityMappings.map(mappingKey));
  for (const requiredMapping of REQUIRED_WORKLOAD_IDENTITY_MAPPINGS) {
    if (!observedMappings.has(mappingKey(requiredMapping))) {
      errors.push(
        `plannedWorkloadIdentityMappings must include ${requiredMapping.namespace}/${requiredMapping.kubernetesServiceAccount} -> ${requiredMapping.googleServiceAccount} with executed false.`,
      );
    }
  }
}

function requireFutureNotExecuted(plan) {
  if (!Array.isArray(plan?.futureNotExecuted)) {
    errors.push('Phase 3K-I plan must include futureNotExecuted array.');
    return;
  }

  for (const command of MUTATION_COMMAND_FRAGMENTS) {
    if (
      !plan.futureNotExecuted.some(
        (entry) => entry.includes(command) && entry.includes('NOT EXECUTED'),
      )
    ) {
      errors.push(`futureNotExecuted must mark mutation command as NOT EXECUTED: ${command}`);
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

function scanMutationCommands(filePath, source) {
  for (const command of MUTATION_COMMAND_FRAGMENTS) {
    for (const [index, line] of source.split(/\r?\n/).entries()) {
      if (line.includes(command) && !line.includes('NOT EXECUTED')) {
        errors.push(
          `${filePath}:${index + 1} contains mutation command not marked NOT EXECUTED: ${command}`,
        );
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
const plan = readRequiredJson(ARTIFACT_PATH, 'Phase 3K-I QA GKE Autopilot cluster plan');

requireExactValues(plan, REQUIRED_VALUES, 'Phase 3K-I QA GKE Autopilot cluster plan');
requireExactValues(
  plan?.recommendedCluster,
  REQUIRED_CLUSTER_VALUES,
  'Phase 3K-I recommended cluster',
);
requireExactValues(
  plan?.networkDependency,
  REQUIRED_NETWORK_DEPENDENCY_VALUES,
  'Phase 3K-I network dependency',
);
requireRequiredArrays(plan);
requireWorkloadIdentityMappings(plan);
requireFutureNotExecuted(plan);

if (plan?.plannedKubernetesNamespace !== REQUIRED_NAMESPACE) {
  errors.push(`plannedKubernetesNamespace must be ${REQUIRED_NAMESPACE}.`);
}
if (plan?.networkDependency?.preferredSubnet !== 'veyviz-qa-gke-subnet') {
  errors.push('networkDependency.preferredSubnet must be veyviz-qa-gke-subnet.');
}
if (plan?.networkDependency?.clusterCreationBlockedUntilNetworkDecisionApproved !== true) {
  errors.push('networkDependency.clusterCreationBlockedUntilNetworkDecisionApproved must be true.');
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
  console.error('QA GKE Autopilot cluster plan check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA GKE Autopilot cluster plan check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- expected account: ${EXPECTED_ACCOUNT}`);
console.log('- plan only: true');
console.log('- GKE clusters created: false');
console.log('- Kubernetes resources created: false');
console.log('- Workload Identity bindings created: false');
console.log(`- recommended cluster: ${REQUIRED_CLUSTER_NAME}`);
console.log('- recommended mode: autopilot');
console.log(`- namespace: ${REQUIRED_NAMESPACE}`);
console.log(`- planned Kubernetes ServiceAccounts: ${REQUIRED_KUBERNETES_SERVICE_ACCOUNTS.length}`);
console.log(`- planned Workload Identity mappings: ${REQUIRED_WORKLOAD_IDENTITY_MAPPINGS.length}`);
console.log(`- network dependency: ${REQUIRED_NETWORK_STRATEGY}`);
console.log('- production path scan passed: yes');
