#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const RESULT_PATH = 'artifacts/architecture/qa-secret-manager-metadata-result.json';
const REPORT_PATH = 'docs/architecture/qa-secret-manager-metadata-result.md';

const REQUIRED_PROJECT_ID = 'veyviz-qa';
const EXPECTED_ACCOUNT = 'quadbridgeltd@gmail.com';
const REQUIRED_MUTATION_SCOPE = 'create-approved-qa-secret-metadata-only';

const REQUIRED_SECRET_NAMES = [
  'veyviz-qa-reports-mongo-uri',
  'veyviz-qa-reports-mongo-password',
  'veyviz-qa-internal-service-token',
  'veyviz-qa-keycloak-admin-bootstrap',
  'veyviz-qa-service-client-ca',
];

const REQUIRED_RESULT_VALUES = {
  phase: '3K-E',
  projectId: REQUIRED_PROJECT_ID,
  expectedAccount: EXPECTED_ACCOUNT,
  activeAccount: EXPECTED_ACCOUNT,
  activeProjectAfterSet: REQUIRED_PROJECT_ID,
  mutationScope: REQUIRED_MUTATION_SCOPE,
  resourcesCreated: true,
  secretVersionsCreated: false,
  secretPayloadsAccessed: false,
  secretPayloadsStored: false,
  iamBindingsChanged: false,
  serviceAccountKeysCreated: false,
  kubernetesServiceAccountsCreated: false,
  namespaceCreated: false,
  gkeClustersCreated: false,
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
  'No secret version was created',
  'No secret payload was stored',
  'No secret payload was accessed',
  'No IAM binding changed',
  'No service account key was created',
  'No Kubernetes ServiceAccount was created',
  'No namespace was created',
  'No GKE cluster was created',
  'No DB was created',
  'No image was built',
  'No image was pushed',
  'No deploy or apply occurred',
  'No production config changed',
  'No service source changed',
  'No external contract changed',
  'Tenant authorization remains unchanged',
];

const FORBIDDEN_PAYLOAD_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
  '-----BEGIN CERTIFICATE-----',
];

const FORBIDDEN_MUTATION_COMMAND_FRAGMENTS = [
  'gcloud secrets versions add',
  'gcloud secrets versions access',
  '--data-file',
  'gcloud secrets add-iam-policy-binding',
  'gcloud projects add-iam-policy-binding',
  'gcloud iam service-accounts add-iam-policy-binding',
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
    errors.push(`Missing required Phase 3K-E Secret Manager metadata file: ${filePath}`);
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

function requireCreatedSecretsOnlyApproved(result) {
  if (!Array.isArray(result?.secretsCreatedByThisPhase)) {
    errors.push('Phase 3K-E result must include secretsCreatedByThisPhase array.');
    return;
  }

  for (const createdSecret of result.secretsCreatedByThisPhase) {
    if (!REQUIRED_SECRET_NAMES.includes(createdSecret)) {
      errors.push(
        `Unapproved Secret Manager metadata entry created by Phase 3K-E: ${createdSecret}`,
      );
    }
  }
}

function requireZeroSecretVersions(result) {
  const versionCounts = result?.secretVersionsExistingAfter;
  if (!versionCounts || typeof versionCounts !== 'object' || Array.isArray(versionCounts)) {
    errors.push('Phase 3K-E result must include secretVersionsExistingAfter object.');
    return;
  }

  for (const secretName of REQUIRED_SECRET_NAMES) {
    if (versionCounts[secretName] !== 0) {
      errors.push(`Phase 3K-E result must show zero versions for ${secretName}.`);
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
const result = readRequiredJson(RESULT_PATH, 'Phase 3K-E QA Secret Manager metadata result');

requireExactValues(result, REQUIRED_RESULT_VALUES, 'Phase 3K-E QA Secret Manager metadata result');
requireArrayIncludes(
  result,
  'secretsRequested',
  REQUIRED_SECRET_NAMES,
  'Phase 3K-E QA Secret Manager metadata result',
);
requireArrayIncludes(
  result,
  'secretsExistingAfter',
  REQUIRED_SECRET_NAMES,
  'Phase 3K-E QA Secret Manager metadata result',
);
requireArrayIncludes(
  result,
  'resourceTypesCreated',
  ['secret-manager-secret-metadata'],
  'Phase 3K-E QA Secret Manager metadata result',
);
requireEmptyArray(
  result,
  'unexpectedSecretsCreatedByThisPhase',
  'Phase 3K-E QA Secret Manager metadata result',
);
requireCreatedSecretsOnlyApproved(result);
requireZeroSecretVersions(result);

if (result?.iamPolicyEtagBefore !== result?.iamPolicyEtagAfter) {
  errors.push('Phase 3K-E result must show unchanged IAM policy etag.');
}

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

scanForbiddenFragments(
  RESULT_PATH,
  resultSource,
  FORBIDDEN_PAYLOAD_FRAGMENTS,
  'payload-looking fragment',
);
scanForbiddenFragments(
  REPORT_PATH,
  reportSource,
  FORBIDDEN_PAYLOAD_FRAGMENTS,
  'payload-looking fragment',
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
  console.error('QA Secret Manager metadata result check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA Secret Manager metadata result check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- expected account: ${EXPECTED_ACCOUNT}`);
console.log(`- requested secret metadata entries: ${REQUIRED_SECRET_NAMES.length}`);
console.log(
  `- secret metadata entries created by this phase: ${result.secretsCreatedByThisPhase.length}`,
);
console.log('- unexpected secret metadata entries created by this phase: 0');
console.log('- secret versions created: false');
console.log('- secret payloads accessed: false');
console.log('- secret payloads stored: false');
console.log('- IAM bindings changed: false');
console.log('- production path scan passed: yes');
