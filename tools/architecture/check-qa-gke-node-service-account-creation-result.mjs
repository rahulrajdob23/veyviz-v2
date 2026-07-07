#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const ARTIFACT_PATH = 'artifacts/architecture/qa-gke-node-service-account-creation-result.json';
const REPORT_PATH = 'docs/architecture/qa-gke-node-service-account-creation-result.md';

const REQUIRED_PHASE = '3K-P';
const REQUIRED_PROJECT_ID = 'veyviz-qa';
const REQUIRED_PROJECT_NUMBER = '283484529137';
const EXPECTED_ACCOUNT = 'quadbridgeltd@gmail.com';
const REQUIRED_SERVICE_ACCOUNT_ID = 'veyviz-qa-gke-node';
const REQUIRED_SERVICE_ACCOUNT_EMAIL = 'veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com';
const REQUIRED_MUTATION_SCOPE = 'create-approved-qa-gke-node-service-account-only';

const REQUIRED_ARTIFACT_VALUES = {
  phase: REQUIRED_PHASE,
  projectId: REQUIRED_PROJECT_ID,
  projectNumber: REQUIRED_PROJECT_NUMBER,
  expectedAccount: EXPECTED_ACCOUNT,
  mutationScope: REQUIRED_MUTATION_SCOPE,
  serviceAccountRequested: REQUIRED_SERVICE_ACCOUNT_EMAIL,
  serviceAccountId: REQUIRED_SERVICE_ACCOUNT_ID,
  serviceAccountExistsAfter: true,
  iamBindingsChanged: false,
  projectIamPolicyEtagUnchanged: true,
  serviceAccountKeysCreated: false,
  userManagedKeyCountAfter: 0,
  gkeClustersCreated: false,
  clusterCredentialsFetched: false,
  kubernetesResourcesCreated: false,
  deploymentPerformed: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  secretAccessGranted: false,
  artifactRegistryWriterGranted: false,
  artifactRegistryReaderGranted: false,
  containerDefaultNodeServiceAccountRoleGranted: false,
  externalContractsChanged: false,
  tenantSemanticsChanged: false,
  natsOrServiceMeshAdded: false,
};

const REQUIRED_REPORT_FRAGMENTS = [
  'No IAM binding changed',
  'No service account key was created',
  'No GKE cluster was created',
  'No cluster credentials were fetched',
  'No Kubernetes resource was created',
  'No deployment occurred',
  'No Secret Manager access was granted',
  'No Artifact Registry Writer was granted',
  'No Artifact Registry Reader was granted',
  'No container default node service account role was granted',
  'Tenant authorization remains unchanged',
  'No external contract changed',
];

const MUTATION_COMMAND_FRAGMENTS = [
  'gcloud projects add-iam-policy-binding',
  'gcloud artifacts repositories add-iam-policy-binding',
  'gcloud iam service-accounts add-iam-policy-binding',
  'gcloud iam service-accounts keys create',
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
    errors.push(`Missing required Phase 3K-P QA GKE node service account file: ${filePath}`);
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

function requireEmptyArray(actual, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }

  if (actual.length !== 0) {
    errors.push(`${label} must be empty.`);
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
      if (line.includes(command)) {
        errors.push(`${filePath}:${index + 1} contains forbidden mutation command: ${command}`);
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
const result = readRequiredJson(
  ARTIFACT_PATH,
  'Phase 3K-P QA GKE node service account creation result',
);

requireExactValues(
  result,
  REQUIRED_ARTIFACT_VALUES,
  'Phase 3K-P QA GKE node service account creation result',
);
requireEmptyArray(
  result?.unexpectedServiceAccountsCreatedByThisPhase,
  'unexpectedServiceAccountsCreatedByThisPhase',
);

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
  console.error('QA GKE node service account creation result check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA GKE node service account creation result check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- project number: ${REQUIRED_PROJECT_NUMBER}`);
console.log(`- expected account: ${EXPECTED_ACCOUNT}`);
console.log(`- phase: ${REQUIRED_PHASE}`);
console.log(`- service account: ${REQUIRED_SERVICE_ACCOUNT_EMAIL}`);
console.log(`- service account exists after: ${String(result.serviceAccountExistsAfter)}`);
console.log(`- create command executed: ${String(result.serviceAccountCreateCommandExecuted)}`);
console.log(`- IAM bindings changed: ${String(result.iamBindingsChanged)}`);
console.log(`- project IAM etag unchanged: ${String(result.projectIamPolicyEtagUnchanged)}`);
console.log(`- service account keys created: ${String(result.serviceAccountKeysCreated)}`);
console.log(`- user-managed key count after: ${String(result.userManagedKeyCountAfter)}`);
console.log(`- GKE clusters created: ${String(result.gkeClustersCreated)}`);
console.log(`- cluster credentials fetched: ${String(result.clusterCredentialsFetched)}`);
console.log('- production path scan passed: yes');
