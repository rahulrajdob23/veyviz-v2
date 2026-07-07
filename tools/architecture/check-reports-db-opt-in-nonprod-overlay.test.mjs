import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-reports-db-opt-in-nonprod-overlay.mjs';
const overlayPath = 'deploy/k8s/overlays/reports-db-opt-in/nonprod';
const kustomizationPath = `${overlayPath}/kustomization.yaml`;
const configMapPatchPath = `${overlayPath}/reports-service-configmap-patch.yaml`;
const readmePath = `${overlayPath}/README.md`;
const artifactPath = 'artifacts/architecture/reports-db-opt-in-nonprod-overlay.json';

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

test('reports DB opt-in non-production overlay files exist', () => {
  for (const filePath of [
    checkerPath,
    kustomizationPath,
    configMapPatchPath,
    readmePath,
    artifactPath,
  ]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('overlay contains reports opt-in config and non-production markings', () => {
  const kustomization = readRequiredSource(kustomizationPath);
  const configMapPatch = readRequiredSource(configMapPatchPath);
  const readme = readRequiredSource(readmePath);

  for (const expectedFragment of [
    '../../../base/reports/reports-service',
    'reports-service-configmap-patch.yaml',
    'veyviz.io/not-production',
    'reports-db-opt-in-nonprod',
  ]) {
    assertContains(kustomization, expectedFragment, 'kustomization');
  }

  for (const expectedFragment of [
    'kind: ConfigMap',
    'name: reports-service-config',
    "REPORTS_DATABASE_CONFIG_OPT_IN: 'true'",
    'REPORTS_DATABASE_ISOLATION_MODE: logical-db-per-service',
    'REPORTS_DATABASE_CLUSTER_REF: shared-managed-mongodb',
    'REPORTS_MONGO_URI_FILE',
    'REPORTS_MONGO_DB',
    'REPORTS_MONGO_USER',
    'REPORTS_MONGO_PASSWORD_FILE',
    "db.veyviz.com/runtime-cutover-approved: 'false'",
  ]) {
    assertContains(configMapPatch, expectedFragment, 'ConfigMap patch');
  }

  for (const expectedFragment of [
    'non-production validation only',
    'Do not apply this overlay to production',
    'rollback',
    'tenant authorization',
  ]) {
    assertContains(readme, expectedFragment, 'README');
  }
});

test('overlay contains no forbidden secret-like values', () => {
  const overlaySources = [
    readRequiredSource(kustomizationPath),
    readRequiredSource(configMapPatchPath),
    readRequiredSource(readmePath),
    readRequiredSource(artifactPath),
  ].join('\n');

  for (const forbiddenPattern of [
    /mongodb:\/\/mongo:27017\/veyviz/,
    /MONGO_DB=veyviz/,
    /password=/,
    /PASSWORD=/,
    /change-me/,
    /__REPLACE_ME__/,
  ]) {
    assert.doesNotMatch(overlaySources, forbiddenPattern);
  }
});

test('checker scans production paths and allows only the reports non-production overlay', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'PRODUCTION_REFERENCE_SCAN_PATHS',
    'FORBIDDEN_PRODUCTION_REFERENCE_FRAGMENTS',
    'deploy/k8s/overlays/reports-db-opt-in/nonprod',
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
    'REPORTS_DATABASE_CONFIG_OPT_IN',
    'reports-db-opt-in',
    'overlays/reports-db-opt-in/nonprod',
    'deploy/k8s/overlays/README.md',
    'isAllowedDeploymentOptInPath',
    'mongodb://mongo:27017/veyviz',
    'MONGO_DB=veyviz',
    'password=',
    'PASSWORD=',
    'change-me',
    '__REPLACE_ME__',
  ]) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('overlay artifact records scaffold-only non-production status', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  assert.equal(artifact.phase, '3F');
  assert.equal(artifact.service, 'reports');
  assert.equal(artifact.overlayPath, overlayPath);
  assert.equal(artifact.productionConfigChanged, false);
  assert.equal(artifact.deploymentApplied, false);
  assert.equal(artifact.runtimeWiringChangedByThisPhase, false);
  assert.equal(artifact.optInFlag, 'REPORTS_DATABASE_CONFIG_OPT_IN');
  assert.equal(artifact.nonProductionOnly, true);
  assert.deepEqual(artifact.requiresSecretFiles, [
    '/run/secrets/veyviz/reports-mongo-uri',
    '/run/secrets/veyviz/reports-mongo-password',
  ]);
});
