#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const INVENTORY_PATH = 'artifacts/architecture/qa-gcp-readiness-inventory.json';
const REPORT_PATH = 'docs/architecture/qa-gcp-readiness-inventory.md';

const REQUIRED_PROJECT_ID = 'veyviz-qa';
const EXPECTED_ACCOUNT = 'quadbridgeltd@gmail.com';

const REQUIRED_INVENTORY_VALUES = {
  phase: '3I',
  projectId: REQUIRED_PROJECT_ID,
  expectedAccount: EXPECTED_ACCOUNT,
  readOnly: true,
  resourcesCreated: false,
  deploymentPerformed: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
};

const REQUIRED_SERVICES = [
  'container.googleapis.com',
  'artifactregistry.googleapis.com',
  'secretmanager.googleapis.com',
  'cloudbuild.googleapis.com',
  'compute.googleapis.com',
  'iam.googleapis.com',
  'iamcredentials.googleapis.com',
  'cloudresourcemanager.googleapis.com',
  'logging.googleapis.com',
  'monitoring.googleapis.com',
  'certificatemanager.googleapis.com',
  'dns.googleapis.com',
  'redis.googleapis.com',
  'sqladmin.googleapis.com',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'No resource was created',
  'No deploy or apply occurred',
  'No production config changed',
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
    errors.push(`Missing required Phase 3I QA readiness file: ${filePath}`);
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

function requireObjectField(object, key, label) {
  if (
    !object ||
    typeof object[key] !== 'object' ||
    object[key] === null ||
    Array.isArray(object[key])
  ) {
    errors.push(`${label} must include object field ${key}.`);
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

const inventorySource = readRequiredFile(INVENTORY_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const inventory = readRequiredJson(INVENTORY_PATH, 'Phase 3I QA readiness inventory');

requireExactValues(inventory, REQUIRED_INVENTORY_VALUES, 'Phase 3I QA readiness inventory');
requireObjectField(inventory, 'requiredServicesStatus', 'Phase 3I QA readiness inventory');
requireObjectField(inventory, 'guardrails', 'Phase 3I QA readiness inventory');

if (inventory?.requiredServicesStatus) {
  for (const requiredService of REQUIRED_SERVICES) {
    if (!Object.hasOwn(inventory.requiredServicesStatus, requiredService)) {
      errors.push(`Phase 3I QA readiness inventory missing service status: ${requiredService}`);
    }
  }
}

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must say: ${fragment}`);
  }
}

scanForbiddenSecretFragments(INVENTORY_PATH, inventorySource);
scanForbiddenSecretFragments(REPORT_PATH, reportSource);
scanProductionReferences();

if (errors.length) {
  console.error('QA GCP readiness inventory check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA GCP readiness inventory check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- expected account: ${EXPECTED_ACCOUNT}`);
console.log(`- resources created: ${String(inventory.resourcesCreated)}`);
console.log(`- deployment performed: ${String(inventory.deploymentPerformed)}`);
console.log('- production path scan passed: yes');
