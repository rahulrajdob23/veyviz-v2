#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath =
  'tools/architecture/check-phase-12i-r-qa-keycloak-bootstrap-admin-secret-shell.mjs';
const artifactPath =
  'artifacts/architecture/phase-12i-r-qa-keycloak-bootstrap-admin-secret-shell.json';
const reportPath = 'docs/architecture/phase-12i-r-qa-keycloak-bootstrap-admin-secret-shell.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function createFixture() {
  const dir = join(tmpdir(), `phase-12i-r-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
  return { dir, artifact, report };
}

function expectFailure(mutator, expectedFragment) {
  const fixture = createFixture();
  try {
    const artifact = JSON.parse(readFileSync(fixture.artifact, 'utf8'));
    mutator(artifact);
    writeFileSync(fixture.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
    const result = spawnSync(
      process.execPath,
      [checkerPath, '--artifact', fixture.artifact, '--report', fixture.report],
      { encoding: 'utf8' },
    );
    assert.notEqual(result.status, 0, 'checker should fail');
    assert.match(`${result.stdout}\n${result.stderr}`, new RegExp(expectedFragment));
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
}

test('Phase 12I-R files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 12I-R evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 12I-R QA keycloak bootstrap admin secret shell check passed/);
});

test('artifact proves blocked durable Keycloak SecretSync convergence', () => {
  const artifact = readArtifact();
  assert.equal(artifact.statusClass, 'blocked');
  assert.equal(artifact.liveProofPassed, false);
  assert.equal(artifact.qaSecretMetadataPresent, true);
  assert.equal(artifact.qaSecretEnabledVersionPresent, true);
  assert.equal(artifact.secretValueAdded, true);
  assert.equal(artifact.secretValuesPrinted, false);
  assert.equal(artifact.qaHelmReleasePresent, true);
  assert.equal(artifact.qaHelmReleaseRevision, 67);
  assert.equal(artifact.qaSecretSyncObjectPresent, true);
  assert.equal(artifact.qaRenderedKeycloakRuntimeSecretProviderPresent, true);
  assert.equal(artifact.qaRenderedKeycloakRuntimeSecretTarget, 'keycloak-runtime-secrets');
  assert.equal(artifact.qaRenderedKeycloakRuntimeSecretRefsTotal, 12);
  assert.equal(artifact.qaRenderedKeycloakRuntimeSecretRefsWithSecretPresent, 12);
  assert.equal(artifact.qaRenderedKeycloakRuntimeSecretRefsWithEnabledVersion, 12);
  assert.equal(artifact.qaRenderedKeycloakRuntimeSecretRefsMissing.length, 0);
  assert.equal(artifact.qaRenderedKeycloakRuntimeSecretRefsEnabledVersionPresent.length, 12);
  assert.equal(artifact.qaRenderedKeycloakRuntimeSecretRefsMetadataOnlyNoEnabledVersion.length, 0);
  assert.equal(
    artifact.qaRenderedKeycloakRuntimeSecretRefsMetadataOnlyNoEnabledVersionLiveCount,
    0,
  );
  assert.equal(artifact.qaRenderedKeycloakRuntimeSecretRefsExistingRuntimeSourceDiscovered, true);
  assert.deepEqual(artifact.qaRuntimeBootstrapSecretKeyNamesObserved, [
    'KEYCLOAK_ADMIN',
    'KEYCLOAK_ADMIN_PASSWORD',
    'KEYCLOAK_CLIENT_SECRET_WEB',
    'TENANT_A_READ_ONLY_PASSWORD',
    'TENANT_A_READ_ONLY_USERNAME',
    'TENANT_B_READ_ONLY_PASSWORD',
    'TENANT_B_READ_ONLY_USERNAME',
  ]);
  assert.deepEqual(artifact.qaWebAuthBootstrapSecretKeyNamesObserved, [
    'INTERNAL_SERVICE_TOKEN',
    'NEXTAUTH_SECRET',
    'OIDC_CLIENT_SECRET',
  ]);
  assert.equal(artifact.qaRuntimeBootstrapSecretContainsAllNineMissingRefs, false);
  assert.equal(artifact.qaWebAuthBootstrapSecretContainsAllNineMissingRefs, false);
  assert.equal(artifact.qaSecretSyncLiveProbeResult, 'create-succeeded');
  assert.equal(
    artifact.qaSecretSyncConditionObserved,
    'Create=True:CreateSucceeded; Update=True:UpdateNoValueChangeSucceeded',
  );
  assert.equal(artifact.qaHelmListProbeResult, 'release-present-revision-67');
  assert.equal(artifact.keycloakServiceAccountLiveProbeResult, 'present');
  assert.equal(artifact.liveKeycloakDeploymentSecretSource, 'keycloak-runtime-secrets');
  assert.equal(artifact.liveKeycloakUsesHelmSecretSync, true);
  assert.equal(artifact.liveKeycloakServiceAccountPresent, true);
  assert.equal(artifact.keycloakRuntimeSecretProviderApplied, true);
  assert.equal(artifact.keycloakRuntimeSecretSyncApplied, true);
  assert.equal(artifact.keycloakRuntimeSyncedSecretPresent, true);
  assert.equal(artifact.productAdminRbacProofPassed, true);
  assert.equal(artifact.adminAuditProofPassed, true);
  assert.equal(artifact.publicIngestMtlsIngressPresent, false);
  assert.equal(artifact.productionReady, false);
});

test('checker rejects fake secret delivery, Helm, mTLS, or production completion', () => {
  expectFailure(
    (artifact) => (artifact.qaSecretMetadataPresent = false),
    'qaSecretMetadataPresent',
  );
  expectFailure(
    (artifact) => (artifact.qaSecretEnabledVersionPresent = false),
    'qaSecretEnabledVersionPresent',
  );
  expectFailure((artifact) => (artifact.secretValueAdded = false), 'secretValueAdded');
  expectFailure((artifact) => (artifact.secretValuesPrinted = true), 'secretValuesPrinted');
  expectFailure((artifact) => (artifact.qaHelmReleasePresent = false), 'qaHelmReleasePresent');
  expectFailure(
    (artifact) => (artifact.qaSecretSyncObjectPresent = false),
    'qaSecretSyncObjectPresent',
  );
  expectFailure(
    (artifact) => (artifact.qaRenderedKeycloakRuntimeSecretRefsWithEnabledVersion = 11),
    'qaRenderedKeycloakRuntimeSecretRefsWithEnabledVersion',
  );
  expectFailure(
    (artifact) => (artifact.qaRenderedKeycloakRuntimeSecretRefsWithEnabledVersion = 3),
    'qaRenderedKeycloakRuntimeSecretRefsWithEnabledVersion',
  );
  expectFailure(
    (artifact) =>
      (artifact.qaRenderedKeycloakRuntimeSecretRefsMetadataOnlyNoEnabledVersionLiveCount = 1),
    'qaRenderedKeycloakRuntimeSecretRefsMetadataOnlyNoEnabledVersionLiveCount',
  );
  expectFailure(
    (artifact) =>
      (artifact.qaRenderedKeycloakRuntimeSecretRefsExistingRuntimeSourceDiscovered = false),
    'qaRenderedKeycloakRuntimeSecretRefsExistingRuntimeSourceDiscovered',
  );
  expectFailure(
    (artifact) => artifact.qaRuntimeBootstrapSecretKeyNamesObserved.push('KEYCLOAK_DB_PASSWORD'),
    'qaRuntimeBootstrapSecretKeyNamesObserved',
  );
  expectFailure(
    (artifact) => (artifact.qaRuntimeBootstrapSecretContainsAllNineMissingRefs = true),
    'qaRuntimeBootstrapSecretContainsAllNineMissingRefs',
  );
  expectFailure(
    (artifact) => (artifact.qaWebAuthBootstrapSecretContainsAllNineMissingRefs = true),
    'qaWebAuthBootstrapSecretContainsAllNineMissingRefs',
  );
  expectFailure(
    (artifact) => (artifact.qaSecretSyncLiveProbeResult = 'provider-error'),
    'qaSecretSyncLiveProbeResult',
  );
  expectFailure(
    (artifact) => (artifact.qaHelmListProbeResult = 'no-release'),
    'qaHelmListProbeResult',
  );
  expectFailure(
    (artifact) => (artifact.keycloakServiceAccountLiveProbeResult = 'not-found'),
    'keycloakServiceAccountLiveProbeResult',
  );
  expectFailure(
    (artifact) => (artifact.liveKeycloakUsesHelmSecretSync = false),
    'liveKeycloakUsesHelmSecretSync',
  );
  expectFailure(
    (artifact) => (artifact.keycloakRuntimeSecretSyncApplied = false),
    'keycloakRuntimeSecretSyncApplied',
  );
  expectFailure(
    (artifact) => (artifact.keycloakRuntimeSyncedSecretPresent = false),
    'keycloakRuntimeSyncedSecretPresent',
  );
  expectFailure(
    (artifact) => (artifact.publicIngestMtlsIngressPresent = true),
    'publicIngestMtlsIngressPresent',
  );
  expectFailure((artifact) => (artifact.productionReady = true), 'productionReady');
});
