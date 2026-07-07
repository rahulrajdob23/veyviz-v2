import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-gcp-foundation-provisioning-plan.mjs';
const planPath = 'docs/architecture/qa-gcp-foundation-provisioning-plan.md';
const artifactPath = 'artifacts/architecture/qa-gcp-foundation-provisioning-plan.json';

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

const forbiddenExecutionCommandFragments = [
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

test('Phase 3J provisioning plan files exist', () => {
  for (const filePath of [checkerPath, planPath, artifactPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker requires plan-only non-deployment values', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'planOnly',
    'resourcesCreated',
    'deploymentPerformed',
    'productionConfigChanged',
    'false',
    'true',
  ]) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker requires approved QA foundation recommendations', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'recommendedClusterMode',
    'autopilot',
    'recommendedClusterName',
    'veyviz-qa-gke-asia-south1',
    'recommendedArtifactRegistryRepo',
    'veyviz-qa',
  ]) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker detects forbidden execution command fragments', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const forbiddenFragment of forbiddenExecutionCommandFragments) {
    assertContains(checkerSource, forbiddenFragment, 'checker');
  }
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
