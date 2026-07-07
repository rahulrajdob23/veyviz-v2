#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const ARTIFACT_PATH = 'artifacts/architecture/qa-standard-gke-cost-control.json';
const REPORT_PATH = 'docs/architecture/qa-standard-gke-cost-control.md';

const REQUIRED_PHASE = '3K-COST-STD';
const REQUIRED_PROJECT_ID = 'veyviz-qa';
const REQUIRED_CLUSTER_NAME = 'veyviz-qa-gke-asia-south1';
const REQUIRED_NAMESPACE = 'veyviz-qa';
const REQUIRED_CLUSTER_MODE = 'standard';

const REQUIRED_ARTIFACT_VALUES = {
  phase: REQUIRED_PHASE,
  projectId: REQUIRED_PROJECT_ID,
  environment: 'qa',
  clusterName: REQUIRED_CLUSTER_NAME,
  clusterMode: REQUIRED_CLUSTER_MODE,
  namespace: REQUIRED_NAMESPACE,
  costRunbookOnly: true,
  liveChangesMade: false,
  clusterDeleted: false,
  nodePoolScaled: false,
  runtimeDeleted: false,
  secretDeleted: false,
  artifactDeleted: false,
  productionResourcesProtected: true,
  tenantBoundaryPreserved: true,
  externalServiceClientCredentialsPreserved: true,
  artifactRegistryImagesPreserved: true,
  secretManagerMetadataPreserved: true,
  operatorTeardownApprovalRequired: true,
  separateArtifactRegistryApprovalRequired: true,
  separateSecretManagerMetadataApprovalRequired: true,
};

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 3K-COST-STD',
  'veyviz-qa',
  'veyviz-qa-gke-asia-south1',
  'Standard GKE',
  'not Autopilot',
  'No live changes were made',
  'Teardown must not delete production resources',
  'Teardown must not delete external service-client credentials',
  'Teardown must not delete Artifact Registry images unless separately approved',
  'Teardown must not delete Secret Manager metadata unless separately approved',
  'Operator approval is required before deleting the QA Standard GKE cluster',
  'Operator approval is required before scaling any QA node pool',
  'Operator approval is required before deleting QA runtime objects',
  'Separate approval is required before deleting Artifact Registry images',
  'Separate approval is required before deleting Secret Manager metadata',
  'tenant authorization and tenant semantics are unchanged',
  'clusterDeleted=false',
  'nodePoolScaled=false',
  'runtimeDeleted=false',
  'secretDeleted=false',
  'artifactDeleted=false',
  'costRunbookOnly=true',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
  'client_secret',
  'private_key',
];
// Regex probe source marker: mongodb\+srv://

const REQUIRED_DECISION_OPTIONS = [
  'keep-running',
  'scale-node-pool-after-approval',
  'delete-qa-runtime-after-approval',
  'delete-qa-standard-cluster-after-approval',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required QA Standard GKE cost-control file: ${filePath}`);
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

function requireDecisionOptions(result) {
  if (!Array.isArray(result?.teardownDecisionOptions)) {
    errors.push('teardownDecisionOptions must be an array.');
    return;
  }

  for (const optionName of REQUIRED_DECISION_OPTIONS) {
    const option = result.teardownDecisionOptions.find((item) => item?.name === optionName);
    if (!option) {
      errors.push(`teardownDecisionOptions must include ${optionName}.`);
      continue;
    }
    if (optionName !== 'keep-running' && option.requiresOperatorApproval !== true) {
      errors.push(`${optionName} must require operator approval.`);
    }
  }
}

function requireApprovalRequirements(result) {
  if (!Array.isArray(result?.approvalRequirements)) {
    errors.push('approvalRequirements must be an array.');
    return;
  }

  const approvalText = result.approvalRequirements.join('\n');
  for (const fragment of [
    'Operator approval is required',
    'cluster delete',
    'node pool scale',
    'runtime delete',
    'separate approval is required before deleting Artifact Registry images',
    'separate approval is required before deleting Secret Manager metadata',
    'External service-client credentials must be preserved',
  ]) {
    if (!approvalText.includes(fragment)) {
      errors.push(`approvalRequirements must include: ${fragment}`);
    }
  }
}

function requireTenantAndProductionBoundaries(result) {
  if (!Array.isArray(result?.tenantSafetyNotes)) {
    errors.push('tenantSafetyNotes must be an array.');
    return;
  }

  const tenantText = result.tenantSafetyNotes.join('\n');
  for (const fragment of [
    'project veyviz-qa',
    'namespace veyviz-qa',
    'Production resources are out of scope',
    'Tenant authorization and tenant semantics remain unchanged',
  ]) {
    if (!tenantText.includes(fragment)) {
      errors.push(`tenantSafetyNotes must include: ${fragment}`);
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

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readRequiredJson(ARTIFACT_PATH, 'Phase 3K-COST-STD QA Standard GKE cost-control');

requireExactValues(
  result,
  REQUIRED_ARTIFACT_VALUES,
  'Phase 3K-COST-STD QA Standard GKE cost-control',
);
requireDecisionOptions(result);
requireApprovalRequirements(result);
requireTenantAndProductionBoundaries(result);

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

scanSecretLookingFragments(ARTIFACT_PATH, artifactSource);
scanSecretLookingFragments(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('QA Standard GKE cost-control check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA Standard GKE cost-control check PASSED');
console.log(`- project: ${REQUIRED_PROJECT_ID}`);
console.log(`- phase: ${REQUIRED_PHASE}`);
console.log('- scope: Standard GKE QA cost-control runbook only');
console.log('- clusterDeleted: false');
console.log('- nodePoolScaled: false');
console.log('- runtimeDeleted: false');
console.log('- secretDeleted: false');
console.log('- artifactDeleted: false');
console.log('- costRunbookOnly: true');
