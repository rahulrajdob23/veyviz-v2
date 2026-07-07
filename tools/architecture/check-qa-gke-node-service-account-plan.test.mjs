import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-gke-node-service-account-plan.mjs';
const artifactPath = 'artifacts/architecture/qa-gke-node-service-account-plan.json';
const reportPath = 'docs/architecture/qa-gke-node-service-account-plan.md';

const requiredCheckerFragments = [
  '3K-O-PLAN',
  'veyviz-qa',
  '283484529137',
  'quadbridgeltd@gmail.com',
  'planOnly',
  'serviceAccountsCreated',
  'iamBindingsChanged',
  'gkeClustersCreated',
  'plannedGkeNodeServiceAccount',
  'veyviz-qa-gke-node',
  'veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com',
];

const requiredRoleFragments = [
  'roles/container.defaultNodeServiceAccount',
  'roles/artifactregistry.reader',
];

const forbiddenPolicyFragments = [
  'default Compute Engine service account',
  'Secret Manager Secret Accessor',
  'Artifact Registry Writer',
];

const mutationCommandFragments = [
  'gcloud iam service-accounts create',
  'gcloud projects add-iam-policy-binding',
  'gcloud artifacts repositories add-iam-policy-binding',
  'gcloud container clusters create-auto',
  'gcloud container clusters get-credentials',
  'kubectl apply',
  'helm upgrade',
  'terraform apply',
];

const forbiddenSecretLookingFragments = [
  'BEGIN PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb\\+srv://',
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

test('Phase 3K-O GKE node service account plan files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker requires approved project, account, plan-only status, and non-mutation flags', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of requiredCheckerFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker requires planned GKE node service account roles', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of requiredRoleFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker forbids default Compute Engine SA and broad node identity grants', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of forbiddenPolicyFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker checks mutation commands and secret-looking fragments', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const mutationFragment of mutationCommandFragments) {
    assertContains(checkerSource, mutationFragment, 'checker');
  }

  for (const forbiddenFragment of forbiddenSecretLookingFragments) {
    assertContains(checkerSource, forbiddenFragment, 'checker');
  }
});

test('checker scans production protected paths', () => {
  const checkerSource = readRequiredSource(checkerPath);

  assertContains(checkerSource, 'PRODUCTION_REFERENCE_SCAN_PATHS', 'checker');
  assertContains(checkerSource, 'REPORTS_DATABASE_CONFIG_OPT_IN', 'checker');
  assertContains(checkerSource, 'reports-db-opt-in', 'checker');
  for (const expectedFragment of productionPathScanFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});
