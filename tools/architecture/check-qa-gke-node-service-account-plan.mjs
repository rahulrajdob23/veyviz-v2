#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const ARTIFACT_PATH = 'artifacts/architecture/qa-gke-node-service-account-plan.json';
const REPORT_PATH = 'docs/architecture/qa-gke-node-service-account-plan.md';

const REQUIRED_PHASE = '3K-O-PLAN';
const REQUIRED_PROJECT_ID = 'veyviz-qa';
const REQUIRED_PROJECT_NUMBER = '283484529137';
const EXPECTED_ACCOUNT = 'quadbridgeltd@gmail.com';
const REQUIRED_NODE_SERVICE_ACCOUNT_ID = 'veyviz-qa-gke-node';
const REQUIRED_NODE_SERVICE_ACCOUNT_EMAIL = 'veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com';
const REQUIRED_NODE_SERVICE_ACCOUNT_DISPLAY_NAME = 'Veyviz QA GKE Node Service Account';
const REQUIRED_ARTIFACT_REPOSITORY_SCOPE =
  'projects/veyviz-qa/locations/asia-south1/repositories/veyviz-qa';

const REQUIRED_ARTIFACT_VALUES = {
  phase: REQUIRED_PHASE,
  projectId: REQUIRED_PROJECT_ID,
  projectNumber: REQUIRED_PROJECT_NUMBER,
  expectedAccount: EXPECTED_ACCOUNT,
  planOnly: true,
  resourcesCreated: false,
  serviceAccountsCreated: false,
  iamBindingsChanged: false,
  serviceAccountKeysCreated: false,
  gkeClustersCreated: false,
  clusterCredentialsFetched: false,
  kubernetesResourcesCreated: false,
  deploymentPerformed: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  externalContractsChanged: false,
  tenantSemanticsChanged: false,
  natsOrServiceMeshAdded: false,
};

const REQUIRED_NODE_SERVICE_ACCOUNT_VALUES = {
  serviceAccountId: REQUIRED_NODE_SERVICE_ACCOUNT_ID,
  email: REQUIRED_NODE_SERVICE_ACCOUNT_EMAIL,
  displayName: REQUIRED_NODE_SERVICE_ACCOUNT_DISPLAY_NAME,
  purpose:
    'minimally privileged service account for future QA GKE Autopilot cluster infrastructure',
  created: false,
};

const REQUIRED_IAM_PLAN = [
  {
    principal: `serviceAccount:${REQUIRED_NODE_SERVICE_ACCOUNT_EMAIL}`,
    role: 'roles/container.defaultNodeServiceAccount',
    scope: `project:${REQUIRED_PROJECT_ID}`,
    executed: false,
  },
  {
    principal: `serviceAccount:${REQUIRED_NODE_SERVICE_ACCOUNT_EMAIL}`,
    role: 'roles/artifactregistry.reader',
    scope: REQUIRED_ARTIFACT_REPOSITORY_SCOPE,
    executed: false,
  },
];

const REQUIRED_DENIED_RULES = [
  'Do not use default Compute Engine service account for the future GKE cluster.',
  'Do not use default Kubernetes ServiceAccount for app workloads.',
  'Do not grant Owner.',
  'Do not grant Editor.',
  'Do not grant Secret Manager Admin.',
  'Do not grant Secret Manager Secret Accessor to the GKE node service account.',
  'Do not grant Artifact Registry Writer to the GKE node service account.',
  'Do not create service account keys.',
  'Do not use production service accounts.',
  'Do not reuse production secrets.',
  'Do not reuse production service-client certificates.',
  'Do not reuse production Redis credentials.',
  'Do not reuse production DB credentials.',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'No service account was created',
  'No IAM binding changed',
  'No service account key was created',
  'No GKE cluster was created',
  'No cluster credentials were fetched',
  'Do not use default Compute Engine service account for the future GKE cluster',
  'Do not use default Kubernetes ServiceAccount for app workloads',
  'DB isolation does not replace tenant authorization',
  'No external AI/service-client/mTLS/Redis contract change',
];

const MUTATION_COMMAND_FRAGMENTS = [
  'gcloud iam service-accounts create',
  'gcloud projects add-iam-policy-binding',
  'gcloud artifacts repositories add-iam-policy-binding',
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

const FORBIDDEN_ALLOWANCE_PATTERNS = [
  /default Compute Engine service account (?:is )?(?:allowed|permitted|approved)/i,
  /use the default Compute Engine service account/i,
  /grant (?:the )?(?:GKE node service account|node service account).*(?:Owner|Editor|Secret Manager Admin|Secret Manager Secret Accessor|Artifact Registry Writer)/i,
  /(?:Owner|Editor|Secret Manager Admin|Secret Manager Secret Accessor|Artifact Registry Writer).*(?:allowed|permitted|approved).*(?:GKE node service account|node service account)/i,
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
    errors.push(`Missing required Phase 3K-O QA GKE node service account plan file: ${filePath}`);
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

function iamPlanKey(entry) {
  return [entry?.principal, entry?.role, entry?.scope, String(entry?.executed)].join('|');
}

function requireFutureIamPlan(plan) {
  if (!Array.isArray(plan?.futureIamPlan)) {
    errors.push('futureIamPlan must be an array.');
    return;
  }

  const observed = new Set(plan.futureIamPlan.map(iamPlanKey));
  for (const requiredEntry of REQUIRED_IAM_PLAN) {
    if (!observed.has(iamPlanKey(requiredEntry))) {
      errors.push(
        `futureIamPlan must include ${requiredEntry.principal} ${requiredEntry.role} ${requiredEntry.scope} with executed false.`,
      );
    }
  }
}

function requireFutureNotExecuted(plan) {
  const commands = [
    ...(Array.isArray(plan?.futureNotExecuted) ? plan.futureNotExecuted : []),
    ...(typeof plan?.futureGkeCreateCommandReference === 'string'
      ? [plan.futureGkeCreateCommandReference]
      : []),
  ];
  if (!commands.length) {
    errors.push('Phase 3K-O plan must include future NOT EXECUTED commands.');
    return;
  }

  for (const command of MUTATION_COMMAND_FRAGMENTS) {
    if (!commands.some((entry) => entry.includes(command) && entry.includes('NOT EXECUTED'))) {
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
        !line.includes('MUTATION_COMMAND_FRAGMENTS')
      ) {
        errors.push(
          `${filePath}:${index + 1} contains mutation command not marked NOT EXECUTED: ${command}`,
        );
      }
    }
  }
}

function scanForbiddenAllowances(filePath, source) {
  for (const [index, line] of source.split(/\r?\n/).entries()) {
    const trimmed = line.trim();
    if (
      trimmed.startsWith('"Do not ') ||
      trimmed.startsWith('- Do not ') ||
      trimmed.includes('must not') ||
      trimmed.includes('instead of the default Compute Engine service account')
    ) {
      continue;
    }

    for (const pattern of FORBIDDEN_ALLOWANCE_PATTERNS) {
      if (pattern.test(trimmed)) {
        errors.push(`${filePath}:${index + 1} appears to allow a forbidden node identity rule.`);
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
const plan = readRequiredJson(ARTIFACT_PATH, 'Phase 3K-O QA GKE node service account plan');

requireExactValues(plan, REQUIRED_ARTIFACT_VALUES, 'Phase 3K-O QA GKE node service account plan');
requireExactValues(
  plan?.plannedGkeNodeServiceAccount,
  REQUIRED_NODE_SERVICE_ACCOUNT_VALUES,
  'plannedGkeNodeServiceAccount',
);
requireFutureIamPlan(plan);
requireArrayIncludesAll(plan?.deniedRules, REQUIRED_DENIED_RULES, 'deniedRules');
requireFutureNotExecuted(plan);

if (plan?.readOnlyInspection?.plannedGkeNodeServiceAccountObserved !== false) {
  errors.push('readOnlyInspection.plannedGkeNodeServiceAccountObserved must be false.');
}

if (plan?.tenantAndExternalBoundary?.dbIsolationDoesNotReplaceTenantAuthorization !== true) {
  errors.push(
    'tenantAndExternalBoundary.dbIsolationDoesNotReplaceTenantAuthorization must be true.',
  );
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
scanForbiddenAllowances(ARTIFACT_PATH, artifactSource);
scanForbiddenAllowances(REPORT_PATH, reportSource);
scanProductionReferences();

if (errors.length) {
  console.error('QA GKE node service account plan check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA GKE node service account plan check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- project number: ${REQUIRED_PROJECT_NUMBER}`);
console.log(`- expected account: ${EXPECTED_ACCOUNT}`);
console.log(`- phase: ${REQUIRED_PHASE}`);
console.log('- plan only: true');
console.log('- service account created: false');
console.log('- IAM bindings changed: false');
console.log('- service account keys created: false');
console.log('- GKE clusters created: false');
console.log('- cluster credentials fetched: false');
console.log(`- planned GKE node service account: ${REQUIRED_NODE_SERVICE_ACCOUNT_EMAIL}`);
console.log(
  '- future IAM roles planned: roles/container.defaultNodeServiceAccount, roles/artifactregistry.reader',
);
console.log('- default Compute Engine service account allowed for future cluster: false');
console.log('- default Kubernetes ServiceAccount allowed for app workloads: false');
console.log('- production path scan passed: yes');
