import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-runtime-smoke-deployment-result.mjs';
const artifactPath = 'artifacts/architecture/qa-runtime-smoke-deployment-result.json';
const reportPath = 'docs/architecture/qa-runtime-smoke-deployment-result.md';

const requiredCheckerFragments = [
  '3K-V-STD',
  'veyviz-qa',
  'veyviz-qa-gke-asia-south1',
  'internal-clusterip-smoke',
  'qa-reports-mongo',
  'reports-service',
  'api-gateway',
  'qa-runtime-internal-token',
  'qa-reports-mongo-auth',
  'reportsDbOptInEnabled',
  'ClusterIP',
  'latest',
  'sha256:',
  'apiGatewayHealthStatus',
  'productionConfigChanged',
  'serviceSourceChanged',
  'externalContractsChanged',
  'tenantSemanticsChanged',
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

test('Phase 3K-V-STD runtime smoke files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker requires runtime smoke fields and resources', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of requiredCheckerFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker requires ClusterIP-only service model', () => {
  const checkerSource = readRequiredSource(checkerPath);

  assertContains(checkerSource, 'loadBalancerServiceCreated', 'checker');
  assertContains(checkerSource, 'nodePortServiceCreated', 'checker');
  assertContains(checkerSource, 'ingressCreated', 'checker');
});

test('checker requires rollout and health success fields', () => {
  const checkerSource = readRequiredSource(checkerPath);

  assertContains(checkerSource, 'reportsRolloutReady', 'checker');
  assertContains(checkerSource, 'apiGatewayRolloutReady', 'checker');
  assertContains(checkerSource, 'mongoRolloutReady', 'checker');
  assertContains(checkerSource, 'apiGatewayHealthStatus: 200', 'checker');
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
