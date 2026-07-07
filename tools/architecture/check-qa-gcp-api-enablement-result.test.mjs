import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-gcp-api-enablement-result.mjs';
const resultPath = 'artifacts/architecture/qa-gcp-api-enablement-result.json';
const reportPath = 'docs/architecture/qa-gcp-api-enablement-result.md';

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

test('Phase 3K-A API enablement files exist', () => {
  for (const filePath of [checkerPath, resultPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker requires approved project and account', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of ['veyviz-qa', 'quadbridgeltd@gmail.com']) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker requires the approved API only', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'cloudresourcemanager.googleapis.com',
    'otherApisEnabledByThisPhase',
    'length',
  ]) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker requires non-resource and non-deployment values', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'resourcesCreated',
    'deploymentPerformed',
    'productionConfigChanged',
    'serviceSourceChanged',
    'kubectlApplyExecuted',
    'helmExecuted',
    'terraformApplyExecuted',
    'dockerPushExecuted',
    'false',
  ]) {
    assertContains(checkerSource, expectedFragment, 'checker');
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
