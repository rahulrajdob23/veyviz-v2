#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const PLAN_PATH = 'docs/architecture/qa-gcp-foundation-provisioning-plan.md';
const ARTIFACT_PATH = 'artifacts/architecture/qa-gcp-foundation-provisioning-plan.json';

const REQUIRED_PROJECT_ID = 'veyviz-qa';
const EXPECTED_ACCOUNT = 'quadbridgeltd@gmail.com';

const REQUIRED_ARTIFACT_VALUES = {
  phase: '3J',
  projectId: REQUIRED_PROJECT_ID,
  expectedAccount: EXPECTED_ACCOUNT,
  planOnly: true,
  resourcesCreated: false,
  deploymentPerformed: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  recommendedClusterMode: 'autopilot',
  recommendedClusterName: 'veyviz-qa-gke-asia-south1',
  recommendedArtifactRegistryRepo: 'veyviz-qa',
};

const REQUIRED_PLAN_FRAGMENTS = [
  'Phase 3J is plan-only',
  'No resources were created',
  'No deployment was performed',
  'No APIs were enabled',
  'No production configuration changed',
  'GKE Autopilot by default',
  'dedicated QA service accounts',
  'Workload Identity before app deployment',
  'No GKE cluster was created',
  'No repository was created',
  'No Secret Manager entries were created',
  'No DB was created',
  'tenant context end to end',
  'Phase 3J changes no external contract',
];

const FORBIDDEN_EXECUTION_COMMAND_FRAGMENTS = [
  'gcloud services enable',
  'gcloud container clusters create',
  'gcloud artifacts repositories create',
  'gcloud secrets create',
  'gcloud iam service-accounts create',
  'kubectl apply',
  'helm upgrade',
  'terraform apply',
  'docker push',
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

const REQUIRED_NOT_EXECUTED_COMMANDS = [
  'NOT EXECUTED: gcloud services enable',
  'NOT EXECUTED: gcloud container clusters create',
  'NOT EXECUTED: gcloud artifacts repositories create',
  'NOT EXECUTED: gcloud secrets create',
  'NOT EXECUTED: gcloud iam service-accounts create',
  'NOT EXECUTED: kubectl apply',
  'NOT EXECUTED: helm upgrade',
  'NOT EXECUTED: terraform apply',
  'NOT EXECUTED: docker push',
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
    errors.push(`Missing required Phase 3J provisioning plan file: ${filePath}`);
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

function scanForbiddenExecutionCommands(filePath, source) {
  const lines = source.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    for (const commandFragment of FORBIDDEN_EXECUTION_COMMAND_FRAGMENTS) {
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

const planSource = readRequiredFile(PLAN_PATH);
const artifactSource = readRequiredFile(ARTIFACT_PATH);
const artifact = readRequiredJson(ARTIFACT_PATH, 'Phase 3J QA GCP foundation provisioning plan');

requireExactValues(
  artifact,
  REQUIRED_ARTIFACT_VALUES,
  'Phase 3J QA GCP foundation provisioning plan',
);
requireObjectField(artifact, 'apiEnablementPlan', 'Phase 3J QA GCP foundation provisioning plan');
requireObjectField(artifact, 'currentQaState', 'Phase 3J QA GCP foundation provisioning plan');
requireArrayIncludes(
  artifact,
  'notExecuted',
  REQUIRED_NOT_EXECUTED_COMMANDS,
  'Phase 3J QA GCP foundation provisioning plan',
);
requireArrayIncludes(
  artifact,
  'securityControls',
  [
    'no production secrets',
    'no production service-client certs',
    'no production Redis credentials',
    'least privilege IAM',
    'dedicated QA service accounts',
    'Workload Identity before app deployment',
    'no broad SSH/RDP exposure',
  ],
  'Phase 3J QA GCP foundation provisioning plan',
);
requireArrayIncludes(
  artifact,
  'nextPhaseOptions',
  [
    '3K-A-api-enablement',
    '3K-B-artifact-registry',
    '3K-C-minimal-gke-foundation',
    '3K-D-secret-metadata',
    '3K-E-reports-db-connection-plan',
  ],
  'Phase 3J QA GCP foundation provisioning plan',
);

if (
  artifact?.apiEnablementPlan?.['cloudresourcemanager.googleapis.com'] !==
  'missing-in-phase-3i-do-not-enable-in-3j'
) {
  errors.push(
    'Phase 3J QA GCP foundation provisioning plan must keep cloudresourcemanager.googleapis.com missing and not enabled.',
  );
}

for (const fragment of REQUIRED_PLAN_FRAGMENTS) {
  if (!planSource.includes(fragment)) {
    errors.push(`${PLAN_PATH} must include: ${fragment}`);
  }
}

for (const sourceEntry of [
  [PLAN_PATH, planSource],
  [ARTIFACT_PATH, artifactSource],
]) {
  const [filePath, source] = sourceEntry;
  scanForbiddenExecutionCommands(filePath, source);
  scanForbiddenSecretFragments(filePath, source);
}

scanProductionReferences();

if (errors.length) {
  console.error('QA GCP foundation provisioning plan check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA GCP foundation provisioning plan check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- expected account: ${EXPECTED_ACCOUNT}`);
console.log(`- plan only: ${String(artifact.planOnly)}`);
console.log(`- resources created: ${String(artifact.resourcesCreated)}`);
console.log(`- deployment performed: ${String(artifact.deploymentPerformed)}`);
console.log('- production path scan passed: yes');
