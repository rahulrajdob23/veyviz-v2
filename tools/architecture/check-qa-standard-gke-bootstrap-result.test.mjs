import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-standard-gke-bootstrap-result.mjs';
const artifactPath = 'artifacts/architecture/qa-standard-gke-bootstrap-result.json';
const reportPath = 'docs/architecture/qa-standard-gke-bootstrap-result.md';

const requiredCheckerFragments = [
  '3K-U-STD',
  'veyviz-qa',
  '283484529137',
  'quadbridgeltd@gmail.com',
  'standard',
  'veyviz-qa-gke-asia-south1',
  'asia-south1-a',
  'e2-standard-2',
  'veyviz-qa-vpc',
  'veyviz-qa-gke-subnet',
  'veyviz-qa-gke-node@veyviz-qa.iam.gserviceaccount.com',
  'veyviz-qa.svc.id.goog',
  'reports-service',
  'api-gateway',
  'qa-validation-runner',
  'qa-db-migration-runner',
  'workloadIdentityBindingsApplied',
  'ksaAnnotationsApplied',
  'workloadsDeployed',
  'applicationServicesCreated',
  'ingressCreated',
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

test('Phase 3K-U-STD bootstrap files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker requires Standard cluster identity and node settings', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of requiredCheckerFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker requires reports and api-gateway images and rejects latest', () => {
  const checkerSource = readRequiredSource(checkerPath);

  assertContains(checkerSource, 'REQUIRED_IMAGES', 'checker');
  assertContains(checkerSource, 'latest', 'checker');
  assertContains(checkerSource, 'sha256:', 'checker');
  assertContains(checkerSource, 'asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa', 'checker');
});

test('checker requires no deployed workload surface', () => {
  const checkerSource = readRequiredSource(checkerPath);

  assertContains(checkerSource, 'workloadsDeployed: false', 'checker');
  assertContains(checkerSource, 'applicationServicesCreated: false', 'checker');
  assertContains(checkerSource, 'ingressCreated: false', 'checker');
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
