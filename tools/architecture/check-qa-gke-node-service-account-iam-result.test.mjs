import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-gke-node-service-account-iam-result.mjs';
const artifactPath = 'artifacts/architecture/qa-gke-node-service-account-iam-result.json';
const reportPath = 'docs/architecture/qa-gke-node-service-account-iam-result.md';

const requiredCheckerFragments = [
  '3K-Q',
  'veyviz-qa',
  '283484529137',
  'quadbridgeltd@gmail.com',
  'grant-approved-qa-gke-node-service-account-minimal-iam-only',
  'veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com',
  'roles/container.defaultNodeServiceAccount',
  'roles/artifactregistry.reader',
  'projects/veyviz-qa/locations/asia-south1/repositories/veyviz-qa',
  'projectIamBindingExistsAfter',
  'repositoryIamBindingExistsAfter',
  'unexpectedIamBindingsAddedByThisPhase',
  'artifactRegistryWriterGranted',
  'secretManagerSecretAccessorGranted',
  'ownerGranted',
  'editorGranted',
  'serviceAccountKeysCreated',
  'userManagedKeyCountAfter',
  'gkeClustersCreated',
  'clusterCredentialsFetched',
  'kubernetesResourcesCreated',
];

const mutationCommandFragments = [
  'gcloud iam service-accounts create',
  'gcloud iam service-accounts keys create',
  'gcloud container clusters create-auto',
  'gcloud container clusters get-credentials',
  'kubectl apply',
  'helm upgrade',
  'terraform apply',
];

const forbiddenRoleFragments = [
  'roles/owner',
  'roles/editor',
  'roles/secretmanager.admin',
  'roles/secretmanager.secretAccessor',
  'roles/artifactregistry.writer',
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

test('Phase 3K-Q GKE node IAM result files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker requires approved project, account, service account, repository, and IAM scope', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of requiredCheckerFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker checks forbidden mutation command families', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const mutationFragment of mutationCommandFragments) {
    assertContains(checkerSource, mutationFragment, 'checker');
  }
});

test('checker checks forbidden broad IAM grants', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const forbiddenRole of forbiddenRoleFragments) {
    assertContains(checkerSource, forbiddenRole, 'checker');
  }
});

test('checker checks secret-looking fragments', () => {
  const checkerSource = readRequiredSource(checkerPath);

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
