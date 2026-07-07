import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-db-opt-in-expansion-gate.mjs';
const gateArtifactPath = 'artifacts/architecture/db-opt-in-expansion-gate.json';
const exampleResultPath =
  'artifacts/architecture/reports-db-opt-in-manual-validation-result.example.json';

const blockedServices = [
  'alerts',
  'topology',
  'analytics',
  'watchlist',
  'forensics',
  'lpr',
  'operations-ledger',
  'device-identity',
  'runtime-config',
  'legal',
  'policy-audit',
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

test('Phase 5A expansion gate files exist', () => {
  for (const filePath of [checkerPath, gateArtifactPath, exampleResultPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker enforces the production/root path scan list', () => {
  const checkerSource = readRequiredSource(checkerPath);

  assertContains(checkerSource, 'PRODUCTION_REFERENCE_SCAN_PATHS', 'checker');
  for (const expectedFragment of productionPathScanFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker allows exactly reports and recordings runtime imports', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'services/reports/src/config/mongo.module.ts',
    'services/recordings/src/config/mongo.module.ts',
    '@veyviz/data-authority',
    'DATABASE_CONFIG_OPT_IN',
    'REPORTS_DATABASE_CONFIG_OPT_IN',
    'RECORDINGS_DATABASE_CONFIG_OPT_IN',
    'allowedRuntimeServices',
    'newAllowedRuntimeService',
    'blockedRuntimeServices',
  ]) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker names every blocked service', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const service of blockedServices) {
    assertContains(checkerSource, service, 'checker');
  }
});

test('gate artifact records reports plus recordings and no implementation expansion elsewhere', () => {
  const artifact = JSON.parse(readRequiredSource(gateArtifactPath));

  assert.equal(artifact.phase, '5A');
  assert.deepEqual(artifact.allowedRuntimeServices, ['reports', 'recordings']);
  assert.equal(artifact.newAllowedRuntimeService, 'recordings');
  assert.equal(artifact.expansionAllowed, true);
  assert.equal(artifact.sharedMongoFallbackRemoved, false);
  assert.equal(artifact.productionPromotionApproved, false);
  assert.equal(artifact.deploymentPerformedByCodex, false);
  assert.equal(artifact.productionConfigChanged, false);
  assert.equal(artifact.runtimeWiringChangedByThisPhase, true);
  assert.equal(artifact.externalContractsChanged, false);
  assert.equal(artifact.tenantSemanticsChanged, false);
  for (const service of blockedServices) {
    assert.equal(artifact.blockedRuntimeServices.includes(service), true);
  }
});

test('example validation result remains example-only and does not unlock reports expansion', () => {
  const example = JSON.parse(readRequiredSource(exampleResultPath));

  assert.equal(example.phase, '3G');
  assert.equal(example.service, 'reports');
  assert.equal(example.validationType, 'manual-non-production');
  assert.equal(example.exampleOnly, true);
  assert.equal(example.approvedForExpansion, false);
});
