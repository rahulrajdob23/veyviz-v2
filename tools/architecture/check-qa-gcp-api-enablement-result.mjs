#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const RESULT_PATH = 'artifacts/architecture/qa-gcp-api-enablement-result.json';
const REPORT_PATH = 'docs/architecture/qa-gcp-api-enablement-result.md';

const REQUIRED_PROJECT_ID = 'veyviz-qa';
const EXPECTED_ACCOUNT = 'quadbridgeltd@gmail.com';
const REQUIRED_API = 'cloudresourcemanager.googleapis.com';

const REQUIRED_RESULT_VALUES = {
  phase: '3K-A',
  projectId: REQUIRED_PROJECT_ID,
  expectedAccount: EXPECTED_ACCOUNT,
  mutationScope: 'enable-one-api-only',
  apiRequested: REQUIRED_API,
  apiEnabledAfter: true,
  resourcesCreated: false,
  deploymentPerformed: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  kubectlApplyExecuted: false,
  helmExecuted: false,
  terraformApplyExecuted: false,
  dockerPushExecuted: false,
};

const REQUIRED_REPORT_FRAGMENTS = [
  'No resources were created',
  'No deploy or apply occurred',
  'No production config changed',
  'No service source changed',
  'No external contract changed',
  'Tenant authorization remains unchanged',
  'No other API was enabled by this phase',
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
    errors.push(`Missing required Phase 3K-A API enablement file: ${filePath}`);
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
const result = readRequiredJson(RESULT_PATH, 'Phase 3K-A QA GCP API enablement result');

requireExactValues(result, REQUIRED_RESULT_VALUES, 'Phase 3K-A QA GCP API enablement result');

if (!Array.isArray(result?.otherApisEnabledByThisPhase)) {
  errors.push('Phase 3K-A result must include otherApisEnabledByThisPhase array.');
} else if (result.otherApisEnabledByThisPhase.length !== 0) {
  errors.push(
    'Phase 3K-A result must not enable any API other than cloudresourcemanager.googleapis.com.',
  );
}

if (result?.apiEnableCommandExecuted !== true && result?.apiEnabledBefore !== true) {
  errors.push(
    'Phase 3K-A result must either execute the approved enable command or record that the API was already enabled before.',
  );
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
  console.error('QA GCP API enablement result check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA GCP API enablement result check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- expected account: ${EXPECTED_ACCOUNT}`);
console.log(`- api requested: ${REQUIRED_API}`);
console.log(`- api enabled after: ${String(result.apiEnabledAfter)}`);
console.log(`- other APIs enabled by this phase: ${result.otherApisEnabledByThisPhase.length}`);
console.log(`- resources created: ${String(result.resourcesCreated)}`);
console.log(`- deployment performed: ${String(result.deploymentPerformed)}`);
console.log('- production path scan passed: yes');
