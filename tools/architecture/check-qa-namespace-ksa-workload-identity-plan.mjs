#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const ARTIFACT_PATH = 'artifacts/architecture/qa-namespace-ksa-workload-identity-plan.json';
const REPORT_PATH = 'docs/architecture/qa-namespace-ksa-workload-identity-plan.md';

const REQUIRED_PROJECT_ID = 'veyviz-qa';
const REQUIRED_PROJECT_NUMBER = '283484529137';
const EXPECTED_ACCOUNT = 'quadbridgeltd@gmail.com';
const REQUIRED_PHASE = '3K-N-PLAN';
const REQUIRED_CLUSTER_NAME = 'veyviz-qa-gke-asia-south1';
const REQUIRED_REGION = 'asia-south1';
const REQUIRED_NAMESPACE = 'veyviz-qa';
const REQUIRED_WORKLOAD_POOL = 'veyviz-qa.svc.id.goog';
const CURRENT_UNSAFE_CONTEXT =
  'gke_surveillance-demo-490508_asia-south1_veyviz-gke-prod-asia-south1';

const REQUIRED_ARTIFACT_VALUES = {
  phase: REQUIRED_PHASE,
  projectId: REQUIRED_PROJECT_ID,
  projectNumber: REQUIRED_PROJECT_NUMBER,
  expectedAccount: EXPECTED_ACCOUNT,
  planOnly: true,
  gkeClustersCreated: false,
  clusterCredentialsFetched: false,
  namespaceCreated: false,
  kubernetesServiceAccountsCreated: false,
  workloadIdentityBindingsCreated: false,
  iamBindingsChanged: false,
  kubectlApplyExecuted: false,
  deploymentPerformed: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  externalContractsChanged: false,
  tenantSemanticsChanged: false,
  natsOrServiceMeshAdded: false,
};

const REQUIRED_CLUSTER_VALUES = {
  name: REQUIRED_CLUSTER_NAME,
  region: REQUIRED_REGION,
  workloadPool: REQUIRED_WORKLOAD_POOL,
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

const REQUIRED_REPORT_FRAGMENTS = [
  'No cluster credentials were fetched',
  'No namespace was created',
  'No Kubernetes ServiceAccount was created',
  'No Workload Identity binding was created',
  'No IAM binding changed',
  'No kubectl apply occurred',
  `No kubectl mutation is allowed while current context is ${CURRENT_UNSAFE_CONTEXT}`,
  'DB isolation does not replace tenant authorization',
  'No external AI/service-client/mTLS/Redis contract change',
  'The default Kubernetes ServiceAccount is not allowed for app workloads',
  'The default Compute Engine service account is not allowed for app workloads',
];

const MUTATION_COMMAND_FRAGMENTS = [
  'gcloud container clusters get-credentials',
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
    errors.push(`Missing required Phase 3K-N QA namespace/KSA/WI plan file: ${filePath}`);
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

function requireArrayIncludesAll(actual, required, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }

  for (const value of required) {
    if (!actual.includes(value)) {
      errors.push(`${label} must include ${value}.`);
    }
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

function requireContextSafetyGate(plan) {
  const gate = plan?.kubectlContextSafetyGate;
  if (!gate || typeof gate !== 'object') {
    errors.push('kubectlContextSafetyGate must be present.');
    return;
  }
  if (gate.currentContextObserved !== CURRENT_UNSAFE_CONTEXT) {
    errors.push(
      `kubectlContextSafetyGate.currentContextObserved must be ${CURRENT_UNSAFE_CONTEXT}.`,
    );
  }
  if (gate.mutationAllowedWithCurrentContext !== false) {
    errors.push('kubectlContextSafetyGate.mutationAllowedWithCurrentContext must be false.');
  }
  requireArrayIncludesAll(
    gate.futureExpectedContextMustContain,
    [REQUIRED_PROJECT_ID, REQUIRED_CLUSTER_NAME],
    'kubectlContextSafetyGate.futureExpectedContextMustContain',
  );
}

function requireDefaultServiceAccountPolicy(plan) {
  const policy = plan?.defaultServiceAccountPolicy;
  if (!policy || typeof policy !== 'object') {
    errors.push('defaultServiceAccountPolicy must be present.');
    return;
  }
  if (policy.defaultKubernetesServiceAccountAllowedForAppWorkloads !== false) {
    errors.push('defaultKubernetesServiceAccountAllowedForAppWorkloads must be false.');
  }
  if (policy.defaultComputeServiceAccountAllowedForAppWorkloads !== false) {
    errors.push('defaultComputeServiceAccountAllowedForAppWorkloads must be false.');
  }
}

function requireFutureNotExecuted(plan) {
  const allCommands = [
    ...(plan?.futureNotExecuted ?? []),
    ...(plan?.futureNotExecutedCommands ?? []),
  ];
  if (!allCommands.length) {
    errors.push('Phase 3K-N plan must include future NOT EXECUTED commands.');
    return;
  }

  for (const command of MUTATION_COMMAND_FRAGMENTS) {
    if (!allCommands.some((entry) => entry.includes(command) && entry.includes('NOT EXECUTED'))) {
      errors.push(`Future command plan must mark mutation command as NOT EXECUTED: ${command}`);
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
      if (
        line.includes(command) &&
        !line.includes('NOT EXECUTED') &&
        !line.includes('futureNotExecuted') &&
        !line.includes('MUTATION_COMMAND_FRAGMENTS') &&
        !/^No .* occurred\.?$/.test(line.trim())
      ) {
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
const plan = readRequiredJson(ARTIFACT_PATH, 'Phase 3K-N QA namespace/KSA/WI plan');

requireExactValues(plan, REQUIRED_ARTIFACT_VALUES, 'Phase 3K-N QA namespace/KSA/WI plan');
requireExactValues(plan?.futureCluster, REQUIRED_CLUSTER_VALUES, 'Phase 3K-N future cluster');

if (plan?.plannedNamespace !== REQUIRED_NAMESPACE) {
  errors.push(`plannedNamespace must be ${REQUIRED_NAMESPACE}.`);
}

requireArrayIncludesAll(
  plan?.plannedKubernetesServiceAccounts,
  REQUIRED_KUBERNETES_SERVICE_ACCOUNTS,
  'plannedKubernetesServiceAccounts',
);
requireWorkloadIdentityMappings(plan);
requireContextSafetyGate(plan);
requireDefaultServiceAccountPolicy(plan);
requireFutureNotExecuted(plan);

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
  console.error('QA namespace/KSA/Workload Identity plan check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA namespace/KSA/Workload Identity plan check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- project number: ${REQUIRED_PROJECT_NUMBER}`);
console.log(`- expected account: ${EXPECTED_ACCOUNT}`);
console.log(`- phase: ${REQUIRED_PHASE}`);
console.log('- plan only: true');
console.log('- cluster credentials fetched: false');
console.log('- namespace created: false');
console.log('- Kubernetes ServiceAccounts created: false');
console.log('- Workload Identity bindings created: false');
console.log('- IAM bindings changed: false');
console.log(`- future cluster: ${REQUIRED_CLUSTER_NAME}`);
console.log(`- future namespace: ${REQUIRED_NAMESPACE}`);
console.log(`- planned Kubernetes ServiceAccounts: ${REQUIRED_KUBERNETES_SERVICE_ACCOUNTS.length}`);
console.log(`- planned Workload Identity mappings: ${REQUIRED_WORKLOAD_IDENTITY_MAPPINGS.length}`);
console.log(`- current context mutation allowed: false (${CURRENT_UNSAFE_CONTEXT})`);
console.log('- default ServiceAccounts allowed for app workloads: false');
console.log('- production path scan passed: yes');
