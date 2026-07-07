import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-gcp-readiness-inventory.mjs';
const inventoryPath = 'artifacts/architecture/qa-gcp-readiness-inventory.json';
const reportPath = 'docs/architecture/qa-gcp-readiness-inventory.md';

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

test('Phase 3I QA readiness files exist', () => {
  for (const filePath of [checkerPath, inventoryPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker pins the approved QA project and account', () => {
  const checkerSource = readRequiredSource(checkerPath);

  assertContains(checkerSource, 'veyviz-qa', 'checker');
  assertContains(checkerSource, 'quadbridgeltd@gmail.com', 'checker');
});

test('checker enforces read-only non-deployment inventory values', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'resourcesCreated',
    'deploymentPerformed',
    'productionConfigChanged',
    'serviceSourceChanged',
    'false',
  ]) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker blocks secret-looking fragments in inventory and report', () => {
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

test('report records no resource creation or deployment', () => {
  const report = readRequiredSource(reportPath);

  for (const expectedFragment of [
    'No resource was created',
    'No deploy or apply occurred',
    'No production config changed',
  ]) {
    assertContains(report, expectedFragment, 'report');
  }
});
