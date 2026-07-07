#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const ARTIFACT_PATH = 'artifacts/architecture/qa-service-account-iam-plan.json';
const REPORT_PATH = 'docs/architecture/qa-service-account-iam-plan.md';

const REQUIRED_PROJECT_ID = 'veyviz-qa';
const EXPECTED_ACCOUNT = 'quadbridgeltd@gmail.com';
const REQUIRED_NAMESPACE = 'veyviz-qa';

const REQUIRED_ARTIFACT_VALUES = {
  phase: '3K-C',
  projectId: REQUIRED_PROJECT_ID,
  expectedAccount: EXPECTED_ACCOUNT,
  activeAccount: EXPECTED_ACCOUNT,
  activeProject: REQUIRED_PROJECT_ID,
  namespace: REQUIRED_NAMESPACE,
  planOnly: true,
  readOnlyGcpCommandsOnly: true,
  resourcesCreated: false,
  serviceAccountsCreated: false,
  iamBindingsChanged: false,
  kubernetesServiceAccountsCreated: false,
  namespaceCreated: false,
  gkeClustersCreated: false,
  secretsCreated: false,
  dbResourcesCreated: false,
  imageBuildExecuted: false,
  dockerPushExecuted: false,
  kubectlApplyExecuted: false,
  helmExecuted: false,
  terraformApplyExecuted: false,
  deploymentPerformed: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  externalContractsChanged: false,
  tenantSemanticsChanged: false,
  natsChanged: false,
  serviceMeshChanged: false,
};

const REQUIRED_SERVICE_ACCOUNTS = [
  {
    serviceAccountId: 'veyviz-qa-reports-runtime',
    email: 'veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com',
    plannedKubernetesServiceAccount: 'reports-service',
  },
  {
    serviceAccountId: 'veyviz-qa-api-gateway-runtime',
    email: 'veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com',
    plannedKubernetesServiceAccount: 'api-gateway',
  },
  {
    serviceAccountId: 'veyviz-qa-validation-runner',
    email: 'veyviz-qa-validation-runner@veyviz-qa.iam.gserviceaccount.com',
    plannedKubernetesServiceAccount: 'qa-validation-runner',
  },
  {
    serviceAccountId: 'veyviz-qa-image-builder',
    email: 'veyviz-qa-image-builder@veyviz-qa.iam.gserviceaccount.com',
    plannedKubernetesServiceAccount: null,
  },
  {
    serviceAccountId: 'veyviz-qa-db-migration-runner',
    email: 'veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com',
    plannedKubernetesServiceAccount: 'qa-db-migration-runner',
  },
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

const REQUIRED_FORBIDDEN_RULES = [
  'default compute service account for app workloads',
  'roles/owner',
  'roles/editor',
  'project-wide secret admin for runtime service accounts',
  'artifact registry writer for runtime service accounts',
  'production service accounts',
  'production secrets',
  'production service-client certificates',
  'production Redis credentials',
  'production DB credentials',
];

const REQUIRED_NOT_EXECUTED_COMMANDS = [
  'NOT EXECUTED: gcloud iam service-accounts create',
  'NOT EXECUTED: gcloud projects add-iam-policy-binding',
  'NOT EXECUTED: gcloud iam service-accounts add-iam-policy-binding',
  'NOT EXECUTED: kubectl create serviceaccount',
  'NOT EXECUTED: kubectl annotate serviceaccount',
  'NOT EXECUTED: kubectl apply',
  'NOT EXECUTED: helm upgrade',
  'NOT EXECUTED: terraform apply',
];

const MUTATION_COMMAND_FRAGMENTS = [
  'gcloud iam service-accounts create',
  'gcloud projects add-iam-policy-binding',
  'gcloud iam service-accounts add-iam-policy-binding',
  'kubectl create serviceaccount',
  'kubectl annotate serviceaccount',
  'kubectl apply',
  'helm upgrade',
  'terraform apply',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'No resources were created',
  'No IAM binding changed',
  'No Kubernetes ServiceAccount was created',
  'No deploy or apply occurred',
  'No production config changed',
  'No service source changed',
  'No external contract changed',
  'Tenant authorization remains unchanged',
  'Do not use the default Compute Engine service account for app workloads',
  'Do not grant Owner',
  'Do not grant Editor',
  'Do not reuse production secrets',
  'Do not reuse production service-client certificates',
  'Do not reuse production Redis credentials',
  'Do not reuse production DB credentials',
];

const FORBIDDEN_SECRET_FRAGMENTS = [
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
    errors.push(`Missing required Phase 3K-C service account IAM plan file: ${filePath}`);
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

function requireArrayIncludes(object, key, expectedValues, label) {
  if (!object || !Array.isArray(object[key])) {
    errors.push(`${label} must include array field ${key}.`);
    return;
  }

  for (const expectedValue of expectedValues) {
    if (!object[key].includes(expectedValue)) {
      errors.push(`${label} ${key} must include ${expectedValue}.`);
    }
  }
}

function requireEmptyArray(object, key, label) {
  if (!Array.isArray(object?.[key])) {
    errors.push(`${label} must include ${key} array.`);
  } else if (object[key].length !== 0) {
    errors.push(`${label} must keep ${key} empty.`);
  }
}

function requirePlannedServiceAccounts(artifact) {
  if (!Array.isArray(artifact?.plannedGoogleServiceAccounts)) {
    errors.push('Phase 3K-C plan must include plannedGoogleServiceAccounts array.');
    return;
  }

  for (const requiredAccount of REQUIRED_SERVICE_ACCOUNTS) {
    const actual = artifact.plannedGoogleServiceAccounts.find(
      (account) => account.serviceAccountId === requiredAccount.serviceAccountId,
    );
    if (!actual) {
      errors.push(`Missing planned service account: ${requiredAccount.serviceAccountId}.`);
      continue;
    }
    if (actual.email !== requiredAccount.email) {
      errors.push(`${requiredAccount.serviceAccountId} must use email ${requiredAccount.email}.`);
    }
    if (
      actual.plannedKubernetesServiceAccount !== requiredAccount.plannedKubernetesServiceAccount
    ) {
      errors.push(
        `${requiredAccount.serviceAccountId} must map to KSA ${requiredAccount.plannedKubernetesServiceAccount}.`,
      );
    }
    if (actual.executed !== false) {
      errors.push(`${requiredAccount.serviceAccountId} must remain executed=false.`);
    }
  }
}

function requireWorkloadIdentityMappings(artifact) {
  if (!Array.isArray(artifact?.plannedWorkloadIdentityMappings)) {
    errors.push('Phase 3K-C plan must include plannedWorkloadIdentityMappings array.');
    return;
  }

  for (const requiredMapping of REQUIRED_WORKLOAD_IDENTITY_MAPPINGS) {
    const actual = artifact.plannedWorkloadIdentityMappings.find(
      (mapping) =>
        mapping.namespace === requiredMapping.namespace &&
        mapping.kubernetesServiceAccount === requiredMapping.kubernetesServiceAccount,
    );
    if (!actual) {
      errors.push(
        `Missing Workload Identity mapping for ${requiredMapping.namespace}/${requiredMapping.kubernetesServiceAccount}.`,
      );
      continue;
    }
    if (actual.googleServiceAccount !== requiredMapping.googleServiceAccount) {
      errors.push(
        `${requiredMapping.namespace}/${requiredMapping.kubernetesServiceAccount} must map to ${requiredMapping.googleServiceAccount}.`,
      );
    }
    if (actual.executed !== false) {
      errors.push(
        `${requiredMapping.namespace}/${requiredMapping.kubernetesServiceAccount} must remain executed=false.`,
      );
    }
  }
}

function requireNoForbiddenCommandsInJsonOutsideNotExecuted(artifact) {
  if (!artifact) {
    return;
  }

  const allowedCommands = new Set(artifact.notExecuted ?? []);
  for (const commandFragment of MUTATION_COMMAND_FRAGMENTS) {
    const matchingNotExecuted = [...allowedCommands].some(
      (command) => command.includes(commandFragment) && command.includes('NOT EXECUTED'),
    );
    if (!matchingNotExecuted) {
      errors.push(`Phase 3K-C plan must record ${commandFragment} only as NOT EXECUTED.`);
    }
  }
}

function scanForbiddenSecretFragments(filePath, source) {
  for (const fragment of FORBIDDEN_SECRET_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden secret-looking fragment: ${fragment}`);
    }
  }
}

function scanReportCommandMarkers(filePath, source) {
  const lines = source.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    for (const commandFragment of MUTATION_COMMAND_FRAGMENTS) {
      if (line.includes(commandFragment) && !line.includes('NOT EXECUTED')) {
        errors.push(
          `${filePath}:${index + 1} contains ${commandFragment} without NOT EXECUTED marker.`,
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
const artifact = readRequiredJson(ARTIFACT_PATH, 'Phase 3K-C QA service account IAM plan');

requireExactValues(artifact, REQUIRED_ARTIFACT_VALUES, 'Phase 3K-C QA service account IAM plan');
requireEmptyArray(artifact, 'gkeClusters', 'Phase 3K-C QA service account IAM plan');
requireArrayIncludes(
  artifact,
  'forbidden',
  REQUIRED_FORBIDDEN_RULES,
  'Phase 3K-C QA service account IAM plan',
);
requireArrayIncludes(
  artifact,
  'notExecuted',
  REQUIRED_NOT_EXECUTED_COMMANDS,
  'Phase 3K-C QA service account IAM plan',
);
requirePlannedServiceAccounts(artifact);
requireWorkloadIdentityMappings(artifact);
requireNoForbiddenCommandsInJsonOutsideNotExecuted(artifact);

if (artifact?.existingServiceAccounts?.length !== 1) {
  errors.push(
    'Phase 3K-C plan must show only the existing Compute Engine default service account.',
  );
} else if (
  artifact.existingServiceAccounts[0]?.email !==
    '283484529137-compute@developer.gserviceaccount.com' ||
  artifact.existingServiceAccounts[0]?.allowedForAppWorkloads !== false
) {
  errors.push(
    'Phase 3K-C plan must prohibit the default Compute Engine service account for app workloads.',
  );
}

if (
  artifact?.artifactRegistryRepository?.name !==
  'projects/veyviz-qa/locations/asia-south1/repositories/veyviz-qa'
) {
  errors.push('Phase 3K-C plan must reference the approved QA Artifact Registry repository.');
}

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

scanForbiddenSecretFragments(ARTIFACT_PATH, artifactSource);
scanForbiddenSecretFragments(REPORT_PATH, reportSource);
scanReportCommandMarkers(REPORT_PATH, reportSource);
scanProductionReferences();

if (errors.length) {
  console.error('QA service account IAM plan check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA service account IAM plan check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- expected account: ${EXPECTED_ACCOUNT}`);
console.log(`- planned service accounts: ${REQUIRED_SERVICE_ACCOUNTS.length}`);
console.log(`- planned Workload Identity mappings: ${REQUIRED_WORKLOAD_IDENTITY_MAPPINGS.length}`);
console.log('- resources created: false');
console.log('- IAM bindings changed: false');
console.log('- Kubernetes ServiceAccounts created: false');
console.log('- production path scan passed: yes');
