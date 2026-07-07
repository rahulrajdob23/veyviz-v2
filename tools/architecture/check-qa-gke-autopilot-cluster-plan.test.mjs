import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-gke-autopilot-cluster-plan.mjs';
const artifactPath = 'artifacts/architecture/qa-gke-autopilot-cluster-plan.json';
const reportPath = 'docs/architecture/qa-gke-autopilot-cluster-plan.md';

const requiredCheckerFragments = [
  'veyviz-qa',
  'quadbridgeltd@gmail.com',
  '3K-I-PLAN',
  'planOnly',
  'gkeClustersCreated',
  'kubernetesResourcesCreated',
  'workloadIdentityBindingsCreated',
  'autopilot',
  'veyviz-qa-gke-asia-south1',
  'veyviz-qa',
  'reports-service',
  'api-gateway',
  'qa-validation-runner',
  'qa-db-migration-runner',
  'dedicated-custom-mode-qa-vpc-before-production-like-validation',
  'networkCreated',
  'subnetCreated',
  'defaultVpcTemporaryUseRequiresExplicitException',
];

const forbiddenMutationFragments = [
  'gcloud container clusters create',
  'gcloud container clusters create-auto',
  'kubectl create namespace',
  'kubectl create serviceaccount',
  'kubectl annotate serviceaccount',
  'gcloud iam service-accounts add-iam-policy-binding',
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

test('Phase 3K-I QA GKE Autopilot plan files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker requires plan-only project, account, cluster, namespace, and KSA posture', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of requiredCheckerFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker checks GKE and Kubernetes mutation command families', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const forbiddenFragment of forbiddenMutationFragments) {
    assertContains(checkerSource, forbiddenFragment, 'checker');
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
