import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-gke-cluster-creation-final-gate.mjs';
const artifactPath = 'artifacts/architecture/qa-gke-cluster-creation-final-gate.json';
const reportPath = 'docs/architecture/qa-gke-cluster-creation-final-gate.md';

const requiredCheckerFragments = [
  '3K-S-PLAN',
  'veyviz-qa',
  '283484529137',
  'quadbridgeltd@gmail.com',
  'planOnly',
  'gkeClustersCreated',
  'clusterCreationApprovedByThisPhase',
  'veyviz-qa-gke-asia-south1',
  'veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com',
  'veyviz-qa-vpc',
  'veyviz-qa-gke-subnet',
  'veyviz-qa-gke-pods',
  'veyviz-qa-gke-services',
  'reports DB secret values',
  'reports and api-gateway images',
  'namespace/KSA/WI',
];

const mutationCommandFragments = [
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

test('Phase 3K-S final gate files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker requires approved project, account, plan-only status, and no cluster mutation', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of requiredCheckerFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker checks GKE, Kubernetes, Helm, and Terraform mutation command families', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const mutationFragment of mutationCommandFragments) {
    assertContains(checkerSource, mutationFragment, 'checker');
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
