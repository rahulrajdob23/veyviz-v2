#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const ARTIFACT_PATH = 'artifacts/architecture/qa-gke-create-command-resolution.json';
const REPORT_PATH = 'docs/architecture/qa-gke-create-command-resolution.md';

const REQUIRED_PHASE = '3K-T-PLAN';
const REQUIRED_PROJECT_ID = 'veyviz-qa';
const REQUIRED_PROJECT_NUMBER = '283484529137';
const EXPECTED_ACCOUNT = 'quadbridgeltd@gmail.com';
const REQUIRED_CLUSTER_NAME = 'veyviz-qa-gke-asia-south1';
const REQUIRED_REGION = 'asia-south1';
const REQUIRED_RELEASE_CHANNEL = 'regular';
const REQUIRED_NETWORK = 'veyviz-qa-vpc';
const REQUIRED_SUBNET = 'veyviz-qa-gke-subnet';
const REQUIRED_SUBNET_FLAG_LITERAL = '--subnetwork=veyviz-qa-gke-subnet';
const REQUIRED_NODE_SERVICE_ACCOUNT = 'veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com';
const DECISION_RESOLVED = 'resolved-command-selected';
const DECISION_BLOCKED = 'cluster-creation-remains-blocked';

const REQUIRED_ARTIFACT_VALUES = {
  phase: REQUIRED_PHASE,
  projectId: REQUIRED_PROJECT_ID,
  projectNumber: REQUIRED_PROJECT_NUMBER,
  expectedAccount: EXPECTED_ACCOUNT,
  planOnly: true,
  gkeClustersCreated: false,
  clusterCredentialsFetched: false,
  kubernetesResourcesCreated: false,
  deploymentPerformed: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  syntaxReviewRequiredByPhase3KS: true,
  clusterCreationApprovedByThisPhase: false,
  requiresOperatorApprovalBeforeExecution: true,
  externalContractsChanged: false,
  tenantSemanticsChanged: false,
  natsOrServiceMeshAdded: false,
};

const REQUIRED_CANDIDATE_NAMES = [
  'candidate-a-with-subnetwork-and-secondary-range-flags',
  'candidate-b-subnetwork-only',
  'candidate-c-secondary-ranges-without-subnetwork',
];

const REQUIRED_RESOLVED_COMMAND_FRAGMENTS = [
  `NOT EXECUTED: gcloud container clusters create-auto ${REQUIRED_CLUSTER_NAME}`,
  `--region=${REQUIRED_REGION}`,
  `--project=${REQUIRED_PROJECT_ID}`,
  `--release-channel=${REQUIRED_RELEASE_CHANNEL}`,
  `--network=${REQUIRED_NETWORK}`,
  REQUIRED_SUBNET_FLAG_LITERAL,
  `--service-account=${REQUIRED_NODE_SERVICE_ACCOUNT}`,
];

const FORBIDDEN_RESOLVED_COMMAND_FRAGMENTS = [
  '--cluster-secondary-range-name',
  '--services-secondary-range-name',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'No GKE cluster was created',
  'No cluster credentials were fetched',
  'No Kubernetes resource was created',
  'Cluster creation is not approved by this phase',
  'Cost approval is still required',
  'Operator approval is still required',
  'DB isolation does not replace tenant authorization',
  'No external AI/service-client/mTLS/Redis contract change',
];

const MUTATION_COMMAND_FRAGMENTS = [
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
    errors.push(`Missing required Phase 3K-T command resolution file: ${filePath}`);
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

function getCandidate(result, name) {
  if (!Array.isArray(result?.candidateCommands)) {
    errors.push('candidateCommands must be an array.');
    return undefined;
  }
  return result.candidateCommands.find((candidate) => candidate?.name === name);
}

function requireCandidateStatuses(result) {
  for (const name of REQUIRED_CANDIDATE_NAMES) {
    if (!getCandidate(result, name)) {
      errors.push(`candidateCommands must include ${name}.`);
    }
  }

  const candidateA = getCandidate(result, 'candidate-a-with-subnetwork-and-secondary-range-flags');
  const candidateB = getCandidate(result, 'candidate-b-subnetwork-only');
  const candidateC = getCandidate(result, 'candidate-c-secondary-ranges-without-subnetwork');

  if (candidateA?.status !== 'blocked') {
    errors.push('candidateA must be blocked.');
  }

  if (candidateC?.status !== 'blocked') {
    errors.push('candidateC must be blocked.');
  }

  if (candidateB && !['recommended', 'blocked'].includes(candidateB.status)) {
    errors.push('candidateB must be recommended or blocked.');
  }
}

function requireDecision(result) {
  if (![DECISION_RESOLVED, DECISION_BLOCKED].includes(result?.decision)) {
    errors.push(`decision must be ${DECISION_RESOLVED} or ${DECISION_BLOCKED}.`);
    return;
  }

  const resolvedCommand = String(result.resolvedFutureClusterCommand ?? '');

  if (result.decision === DECISION_RESOLVED) {
    for (const fragment of REQUIRED_RESOLVED_COMMAND_FRAGMENTS) {
      if (!resolvedCommand.includes(fragment)) {
        errors.push(`resolvedFutureClusterCommand must include ${fragment}.`);
      }
    }

    for (const fragment of FORBIDDEN_RESOLVED_COMMAND_FRAGMENTS) {
      if (resolvedCommand.includes(fragment)) {
        errors.push(`resolvedFutureClusterCommand must not include ${fragment}.`);
      }
    }
  }

  if (result.decision === DECISION_BLOCKED && resolvedCommand.trim().length > 0) {
    errors.push(
      'resolvedFutureClusterCommand must be empty when cluster creation remains blocked.',
    );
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
      if (line.includes(command) && !line.includes('NOT EXECUTED') && !line.includes('--help')) {
        errors.push(`${filePath}:${index + 1} contains unmarked mutation command: ${command}`);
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
const result = readRequiredJson(ARTIFACT_PATH, 'Phase 3K-T QA GKE command resolution');

requireExactValues(result, REQUIRED_ARTIFACT_VALUES, 'Phase 3K-T QA GKE command resolution');
requireCandidateStatuses(result);
requireDecision(result);

if (result?.gcloudHelpFindings?.warningObserved !== true) {
  errors.push('gcloudHelpFindings.warningObserved must be true.');
}

if (
  result?.gcloudHelpFindings?.candidateBSupportedByHelp !== true &&
  result?.decision === DECISION_RESOLVED
) {
  errors.push('candidateBSupportedByHelp must be true when Candidate B is selected.');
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
scanProductionReferences();

if (errors.length) {
  console.error('QA GKE create command resolution check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA GKE create command resolution check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- project number: ${REQUIRED_PROJECT_NUMBER}`);
console.log(`- expected account: ${EXPECTED_ACCOUNT}`);
console.log(`- phase: ${REQUIRED_PHASE}`);
console.log(`- plan only: ${String(result.planOnly)}`);
console.log(`- Candidate A status: ${getCandidate(result, REQUIRED_CANDIDATE_NAMES[0])?.status}`);
console.log(`- Candidate B status: ${getCandidate(result, REQUIRED_CANDIDATE_NAMES[1])?.status}`);
console.log(`- Candidate C status: ${getCandidate(result, REQUIRED_CANDIDATE_NAMES[2])?.status}`);
console.log(`- selected decision: ${result.decision}`);
console.log(
  `- cluster creation approved by this phase: ${String(result.clusterCreationApprovedByThisPhase)}`,
);
console.log(`- GKE cluster count: ${String(result.gkeClusterCount)}`);
console.log('- production path scan passed: yes');
