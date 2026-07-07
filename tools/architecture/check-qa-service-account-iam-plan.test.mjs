import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-service-account-iam-plan.mjs';
const artifactPath = 'artifacts/architecture/qa-service-account-iam-plan.json';
const reportPath = 'docs/architecture/qa-service-account-iam-plan.md';

const plannedServiceAccountIds = [
  'veyviz-qa-reports-runtime',
  'veyviz-qa-api-gateway-runtime',
  'veyviz-qa-validation-runner',
  'veyviz-qa-image-builder',
  'veyviz-qa-db-migration-runner',
];

const plannedKubernetesServiceAccounts = [
  'reports-service',
  'api-gateway',
  'qa-validation-runner',
  'qa-db-migration-runner',
];

const forbiddenRules = [
  'default compute service account for app workloads',
  'roles/owner',
  'roles/editor',
  'project-wide secret admin for runtime service accounts',
  'artifact registry writer for runtime service accounts',
  'production secrets',
  'production service-client certificates',
  'production Redis credentials',
  'production DB credentials',
];

const mutationCommandFragments = [
  'gcloud iam service-accounts create',
  'gcloud projects add-iam-policy-binding',
  'gcloud iam service-accounts add-iam-policy-binding',
  'kubectl create serviceaccount',
  'kubectl annotate serviceaccount',
  'kubectl apply',
  'helm upgrade',
  'terraform apply',
];

const productionPathScanFragments = [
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

const forbiddenSecretFragments = [
  'BEGIN PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
];

function readRequiredSource(filePath) {
  assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  return readFileSync(filePath, 'utf8');
}

function assertContains(source, expectedFragment, label) {
  assert.match(
    source,
    new RegExp(expectedFragment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    `${label} must include ${expectedFragment}`,
  );
}

test('Phase 3K-C service account IAM plan files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker requires the approved QA project and plan-only state', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'veyviz-qa',
    'quadbridgeltd@gmail.com',
    'planOnly',
    'serviceAccountsCreated',
    'iamBindingsChanged',
    'kubernetesServiceAccountsCreated',
    'deploymentPerformed',
    'productionConfigChanged',
    'serviceSourceChanged',
    'externalContractsChanged',
    'tenantSemanticsChanged',
  ]) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker requires all planned service account identities and Kubernetes mappings', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    ...plannedServiceAccountIds,
    ...plannedKubernetesServiceAccounts,
    'plannedGoogleServiceAccounts',
    'plannedWorkloadIdentityMappings',
    'executed',
  ]) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker requires denied roles and production credential reuse controls', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of forbiddenRules) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker blocks execution commands unless recorded as not executed', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of mutationCommandFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
  assertContains(checkerSource, 'notExecuted', 'checker');
  assertContains(checkerSource, 'NOT EXECUTED', 'checker');
});

test('checker blocks secret-looking fragments', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const forbiddenFragment of forbiddenSecretFragments) {
    assertContains(checkerSource, forbiddenFragment, 'checker');
  }
});

test('checker scans production paths for reports DB opt-in references', () => {
  const checkerSource = readRequiredSource(checkerPath);

  assertContains(checkerSource, 'PRODUCTION_REFERENCE_SCAN_PATHS', 'checker');
  assertContains(checkerSource, 'REPORTS_DATABASE_CONFIG_OPT_IN', 'checker');
  assertContains(checkerSource, 'reports-db-opt-in', 'checker');
  for (const expectedFragment of productionPathScanFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});
