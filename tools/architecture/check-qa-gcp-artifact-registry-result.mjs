#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const RESULT_PATH = 'artifacts/architecture/qa-gcp-artifact-registry-result.json';
const REPORT_PATH = 'docs/architecture/qa-gcp-artifact-registry-result.md';

const REQUIRED_PROJECT_ID = 'veyviz-qa';
const EXPECTED_ACCOUNT = 'quadbridgeltd@gmail.com';
const REQUIRED_REPOSITORY = 'veyviz-qa';
const REQUIRED_REPOSITORY_LOCATION = 'asia-south1';
const REQUIRED_REPOSITORY_FORMAT = 'docker';
const REQUIRED_REPOSITORY_NAME = 'projects/veyviz-qa/locations/asia-south1/repositories/veyviz-qa';

const REQUIRED_RESULT_VALUES = {
  phase: '3K-B',
  projectId: REQUIRED_PROJECT_ID,
  expectedAccount: EXPECTED_ACCOUNT,
  mutationScope: 'create-one-artifact-registry-repository-only',
  repositoryRequested: REQUIRED_REPOSITORY,
  repositoryLocation: REQUIRED_REPOSITORY_LOCATION,
  repositoryFormat: REQUIRED_REPOSITORY_FORMAT,
  repositoryExistsAfter: true,
  deploymentPerformed: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  imageBuildExecuted: false,
  dockerPushExecuted: false,
  kubectlApplyExecuted: false,
  helmExecuted: false,
  terraformApplyExecuted: false,
  iamBindingsChanged: false,
  secretsCreated: false,
  gkeClustersCreated: false,
  dbResourcesCreated: false,
  externalContractsChanged: false,
  tenantSemanticsChanged: false,
};

const REQUIRED_REPORT_FRAGMENTS = [
  'No image was built',
  'No image was pushed',
  'No IAM binding changed',
  'No GKE cluster was created',
  'No Secret Manager secret was created',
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
    errors.push(`Missing required Phase 3K-B Artifact Registry file: ${filePath}`);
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

function requireExactArray(object, key, expectedValues, label) {
  if (!Array.isArray(object?.[key])) {
    errors.push(`${label} must include ${key} array.`);
    return;
  }

  const actual = object[key];
  if (
    actual.length !== expectedValues.length ||
    actual.some((value, index) => value !== expectedValues[index])
  ) {
    errors.push(`${label} must set ${key}: ${JSON.stringify(expectedValues)}.`);
  }
}

function scanForbiddenSecretFragments(filePath, source) {
  for (const fragment of FORBIDDEN_SECRET_FRAGMENTS) {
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

const resultSource = readRequiredFile(RESULT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readRequiredJson(RESULT_PATH, 'Phase 3K-B QA Artifact Registry result');

requireExactValues(result, REQUIRED_RESULT_VALUES, 'Phase 3K-B QA Artifact Registry result');
requireEmptyArray(
  result,
  'otherRepositoriesCreatedByThisPhase',
  'Phase 3K-B QA Artifact Registry result',
);
requireEmptyArray(result, 'apisEnabledByThisPhase', 'Phase 3K-B QA Artifact Registry result');

if (result?.repositoryCreateCommandExecuted === true) {
  requireExactArray(
    result,
    'repositoriesCreatedByThisPhase',
    [REQUIRED_REPOSITORY_NAME],
    'Phase 3K-B QA Artifact Registry result',
  );
} else if (result?.repositoryCreateCommandExecuted === false) {
  requireEmptyArray(
    result,
    'repositoriesCreatedByThisPhase',
    'Phase 3K-B QA Artifact Registry result',
  );
} else {
  errors.push('Phase 3K-B result must set repositoryCreateCommandExecuted to a boolean.');
}

if (result?.repository?.name !== REQUIRED_REPOSITORY_NAME) {
  errors.push(`Phase 3K-B result repository.name must be ${REQUIRED_REPOSITORY_NAME}.`);
}

if (result?.repository?.format !== 'DOCKER') {
  errors.push('Phase 3K-B result repository.format must be DOCKER.');
}

if (result?.repository?.mode !== 'STANDARD_REPOSITORY') {
  errors.push('Phase 3K-B result repository.mode must be STANDARD_REPOSITORY.');
}

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

for (const sourceEntry of [
  [RESULT_PATH, resultSource],
  [REPORT_PATH, reportSource],
]) {
  const [filePath, source] = sourceEntry;
  scanForbiddenSecretFragments(filePath, source);
}

scanProductionReferences();

if (errors.length) {
  console.error('QA GCP Artifact Registry result check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA GCP Artifact Registry result check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- expected account: ${EXPECTED_ACCOUNT}`);
console.log(`- repository requested: ${REQUIRED_REPOSITORY}`);
console.log(`- repository location: ${REQUIRED_REPOSITORY_LOCATION}`);
console.log(`- repository format: ${REQUIRED_REPOSITORY_FORMAT}`);
console.log(`- repository exists after: ${String(result.repositoryExistsAfter)}`);
console.log(`- create command executed: ${String(result.repositoryCreateCommandExecuted)}`);
console.log(
  `- other repositories created by this phase: ${result.otherRepositoriesCreatedByThisPhase.length}`,
);
console.log(`- APIs enabled by this phase: ${result.apisEnabledByThisPhase.length}`);
console.log(`- deployment performed: ${String(result.deploymentPerformed)}`);
console.log('- production path scan passed: yes');
