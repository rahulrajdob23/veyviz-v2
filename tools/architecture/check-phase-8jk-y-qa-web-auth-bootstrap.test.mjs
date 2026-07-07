import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-8jk-y-qa-web-auth-bootstrap.mjs';
const artifactPath = 'artifacts/architecture/phase-8jk-y-qa-web-auth-bootstrap.json';
const reportPath = 'docs/architecture/phase-8jk-y-qa-web-auth-bootstrap.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-8jk-y-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readReport());
  return { dir, artifact, report };
}

function runChecker(fixture) {
  return spawnSync(
    process.execPath,
    [checkerPath, '--artifact', fixture.artifact, '--report', fixture.report],
    { encoding: 'utf8' },
  );
}

function mutateArtifact(fixture, mutator) {
  const artifact = JSON.parse(readFileSync(fixture.artifact, 'utf8'));
  mutator(artifact);
  writeFileSync(fixture.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
}

function expectFailure(mutator, expectedFragment) {
  const fixture = createFixture();
  try {
    mutator(fixture);
    const result = runChecker(fixture);
    assert.notEqual(result.status, 0, 'checker should fail');
    assert.match(`${result.stdout}\n${result.stderr}`, new RegExp(expectedFragment));
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
}

test('Phase 8JK-Y files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 8JK-Y packet', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 8JK-Y QA web auth bootstrap check passed/);
});

test('artifact records QA web bootstrap but not auth readiness', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '8JK-Y');
  assert.equal(artifact.projectId, 'veyviz-qa');
  assert.equal(artifact.namespace, 'veyviz-qa');
  assert.equal(artifact.liveMutationPerformed, true);
  assert.equal(artifact.qaWebTargetAvailable, true);
  assert.equal(artifact.qaWebTargetStatus.webDeploymentAvailable, true);
  assert.equal(artifact.qaWebTargetStatus.webServiceType, 'ClusterIP');
  assert.equal(artifact.qaAuthTenantPairAvailable, false);
  assert.equal(artifact.readyFor8J8K8LExecution, false);
});

test('artifact records GCP Secret Manager metadata check without usable payload', () => {
  const artifact = readArtifact();
  assert.equal(artifact.qaAuthTenantPairStatus.gcpSecretManagerChecked, true);
  assert.equal(artifact.qaAuthTenantPairStatus.gcpSecretManagerProject, 'veyviz-qa');
  assert.equal(artifact.qaAuthTenantPairStatus.keycloakAdminBootstrapSecretExists, true);
  assert.equal(
    artifact.qaAuthTenantPairStatus.keycloakAdminBootstrapSecretName,
    'veyviz-qa-keycloak-admin-bootstrap',
  );
  assert.equal(artifact.qaAuthTenantPairStatus.keycloakAdminBootstrapEnabledVersionAvailable, false);
  assert.equal(artifact.qaAuthTenantPairStatus.keycloakAdminBootstrapAccessibleVersionAvailable, false);
  assert.equal(artifact.qaAuthTenantPairStatus.keycloakAdminPasswordAvailableFromGcpSecrets, false);
  assert.equal(artifact.qaAuthTenantPairStatus.gcpSecretValuePrinted, false);
  assert.match(artifact.qaAuthTenantPairStatus.secretVersionAccessResult, /NOT_FOUND/);
});

test('artifact records no public ingress, storage states, or forbidden auth shortcuts', () => {
  const artifact = readArtifact();
  assert.equal(artifact.publicIngressCreated, false);
  assert.equal(artifact.storageStatesCommitted, false);
  assert.equal(artifact.tenantAReadOnlyStorageStateCreated, false);
  assert.equal(artifact.tenantBReadOnlyStorageStateCreated, false);
  assert.deepEqual(artifact.storageStateStatus.localStorageStateFilesCreated, []);
  assert.deepEqual(artifact.liveEvidence.ingressObjectsObserved, []);
  assert.equal(artifact.forbiddenMutationStatus.authDisabled, false);
  assert.equal(artifact.forbiddenMutationStatus.apiGatewayOrAuthMiddlewareChanged, false);
});

test('checker rejects fake readiness and non-ClusterIP service exposure', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.readyFor8J8K8LExecution = true;
      }),
    'readyFor8J8K8LExecution',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.qaWebTargetStatus.webServiceType = 'LoadBalancer';
      }),
    'webServiceType',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.liveEvidence.servicesObserved.web = 'NodePort';
      }),
    'liveEvidence.servicesObserved.web',
  );
});

test('checker rejects public ingress, storage state claims, and secret-looking material', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.publicIngressCreated = true;
      }),
    'publicIngressCreated',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.storageStateStatus.localStorageStateFilesCreated.push(
          '.tmp-phase-8jk-y-auth/tenant-a.storage-state.json',
        );
      }),
    'localStorageStateFilesCreated',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});

test('checker rejects fake Secret Manager version and payload availability', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.qaAuthTenantPairStatus.keycloakAdminBootstrapEnabledVersionAvailable = true;
      }),
    'keycloakAdminBootstrapEnabledVersionAvailable',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.qaAuthTenantPairStatus.keycloakAdminPasswordAvailableFromGcpSecrets = true;
      }),
    'keycloakAdminPasswordAvailableFromGcpSecrets',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.qaAuthTenantPairStatus.gcpSecretValuePrinted = true;
      }),
    'gcpSecretValuePrinted',
  );
});
