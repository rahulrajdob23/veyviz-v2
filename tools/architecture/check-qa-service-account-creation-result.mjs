#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const RESULT_PATH = 'artifacts/architecture/qa-service-account-creation-result.json';
const REPORT_PATH = 'docs/architecture/qa-service-account-creation-result.md';

const REQUIRED_PROJECT_ID = 'veyviz-qa';
const EXPECTED_ACCOUNT = 'quadbridgeltd@gmail.com';
const REQUIRED_MUTATION_SCOPE = 'create-approved-qa-google-service-accounts-only';

const REQUIRED_SERVICE_ACCOUNT_EMAILS = [
  'veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com',
  'veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com',
  'veyviz-qa-validation-runner@veyviz-qa.iam.gserviceaccount.com',
  'veyviz-qa-image-builder@veyviz-qa.iam.gserviceaccount.com',
  'veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com',
];

const REQUIRED_RESULT_VALUES = {
  phase: '3K-D',
  projectId: REQUIRED_PROJECT_ID,
  expectedAccount: EXPECTED_ACCOUNT,
  activeAccount: EXPECTED_ACCOUNT,
  activeProjectAfterSet: REQUIRED_PROJECT_ID,
  mutationScope: REQUIRED_MUTATION_SCOPE,
  resourcesCreated: true,
  iamBindingsChanged: false,
  serviceAccountKeysCreated: false,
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
  natsOrServiceMeshAdded: false,
};

const REQUIRED_REPORT_FRAGMENTS = [
  'No IAM binding changed',
  'No service account key was created',
  'No Kubernetes ServiceAccount was created',
  'No namespace was created',
  'No GKE cluster was created',
  'No Secret Manager secret was created',
  'No DB was created',
  'No image was built',
  'No image was pushed',
  'No deploy or apply occurred',
  'No production config changed',
  'No service source changed',
  'No external contract changed',
  'Tenant authorization remains unchanged',
];

const FORBIDDEN_SECRET_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
];

const FORBIDDEN_MUTATION_COMMAND_FRAGMENTS = [
  'gcloud iam service-accounts keys create',
  'gcloud projects add-iam-policy-binding',
  'gcloud iam service-accounts add-iam-policy-binding',
  'kubectl create serviceaccount',
  'kubectl annotate serviceaccount',
  'kubectl apply',
  'helm upgrade',
  'terraform apply',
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
    errors.push(`Missing required Phase 3K-D service account creation file: ${filePath}`);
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

function requireEmptyArray(object, key, label) {
  if (!Array.isArray(object?.[key])) {
    errors.push(`${label} must include ${key} array.`);
  } else if (object[key].length !== 0) {
    errors.push(`${label} must keep ${key} empty.`);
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

function requireCreatedAccountsOnlyApproved(result) {
  if (!Array.isArray(result?.serviceAccountsCreatedByThisPhase)) {
    errors.push('Phase 3K-D result must include serviceAccountsCreatedByThisPhase array.');
    return;
  }

  for (const createdAccount of result.serviceAccountsCreatedByThisPhase) {
    if (!REQUIRED_SERVICE_ACCOUNT_EMAILS.includes(createdAccount)) {
      errors.push(`Unapproved service account created by Phase 3K-D: ${createdAccount}`);
    }
  }
}

function scanForbiddenFragments(filePath, source, fragments, label) {
  for (const fragment of fragments) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden ${label}: ${fragment}`);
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

const resultSource = readRequiredFile(RESULT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readRequiredJson(RESULT_PATH, 'Phase 3K-D QA service account creation result');

requireExactValues(result, REQUIRED_RESULT_VALUES, 'Phase 3K-D QA service account creation result');
requireArrayIncludes(
  result,
  'serviceAccountsRequested',
  REQUIRED_SERVICE_ACCOUNT_EMAILS,
  'Phase 3K-D QA service account creation result',
);
requireArrayIncludes(
  result,
  'serviceAccountsExistingAfter',
  REQUIRED_SERVICE_ACCOUNT_EMAILS,
  'Phase 3K-D QA service account creation result',
);
requireArrayIncludes(
  result,
  'resourceTypesCreated',
  ['google-service-account'],
  'Phase 3K-D QA service account creation result',
);
requireEmptyArray(
  result,
  'unexpectedServiceAccountsCreatedByThisPhase',
  'Phase 3K-D QA service account creation result',
);
requireEmptyArray(
  result,
  'iamPolicyBindingsChangedByThisPhase',
  'Phase 3K-D QA service account creation result',
);
requireCreatedAccountsOnlyApproved(result);

if (result?.iamPolicyEtagBefore !== result?.iamPolicyEtagAfter) {
  errors.push('Phase 3K-D result must show unchanged IAM policy etag.');
}

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

scanForbiddenFragments(
  RESULT_PATH,
  resultSource,
  FORBIDDEN_SECRET_FRAGMENTS,
  'secret-looking fragment',
);
scanForbiddenFragments(
  REPORT_PATH,
  reportSource,
  FORBIDDEN_SECRET_FRAGMENTS,
  'secret-looking fragment',
);
scanForbiddenFragments(
  RESULT_PATH,
  resultSource,
  FORBIDDEN_MUTATION_COMMAND_FRAGMENTS,
  'mutation command fragment',
);
scanForbiddenFragments(
  REPORT_PATH,
  reportSource,
  FORBIDDEN_MUTATION_COMMAND_FRAGMENTS,
  'mutation command fragment',
);
scanProductionReferences();

if (errors.length) {
  console.error('QA service account creation result check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA service account creation result check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- expected account: ${EXPECTED_ACCOUNT}`);
console.log(`- requested service accounts: ${REQUIRED_SERVICE_ACCOUNT_EMAILS.length}`);
console.log(
  `- service accounts created by this phase: ${result.serviceAccountsCreatedByThisPhase.length}`,
);
console.log('- unexpected service accounts created by this phase: 0');
console.log('- IAM bindings changed: false');
console.log('- service account keys created: false');
console.log('- production path scan passed: yes');
