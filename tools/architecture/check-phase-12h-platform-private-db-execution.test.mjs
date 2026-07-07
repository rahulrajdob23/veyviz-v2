#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12h-platform-private-db-execution.mjs';
const artifactPath = 'artifacts/architecture/phase-12h-platform-private-db-execution.json';
const reportPath = 'docs/architecture/phase-12h-platform-private-db-execution.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function createFixture() {
  const dir = join(tmpdir(), `phase-12h-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
  return { dir, artifact, report };
}

function runChecker(fixture) {
  return spawnSync(
    process.execPath,
    [checkerPath, '--artifact', fixture.artifact, '--report', fixture.report],
    { encoding: 'utf8' },
  );
}

function expectFailure(mutator, expectedFragment) {
  const fixture = createFixture();
  try {
    const artifact = JSON.parse(readFileSync(fixture.artifact, 'utf8'));
    mutator(artifact);
    writeFileSync(fixture.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
    const result = runChecker(fixture);
    assert.notEqual(result.status, 0, 'checker should fail');
    assert.match(`${result.stdout}\n${result.stderr}`, new RegExp(expectedFragment));
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
}

test('Phase 12H files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 12H evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 12H platform private DB execution check passed/);
});

test('artifact records platform DB execution honestly', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '12H');
  assert.equal(artifact.liveMutationPerformed, true);
  assert.equal(artifact.policyAuditDbReady, 'pass');
  assert.equal(artifact.policyAuditDbName, 'veyviz_policy_audit');
  assert.equal(artifact.policyAuditDbUserName, 'veyviz_policy_audit_app');
  assert.equal(artifact.policyAuditServiceType, 'ClusterIP');
  assert.equal(artifact.policyAuditHealthLive, 'pass');
  assert.equal(artifact.policyAuditHealthReady, 'pass');
  assert.equal(artifact.policyAuditHealthDeep, 'pass');
  assert.equal(artifact.runtimeConfigDbReady, 'pass');
  assert.equal(artifact.deviceIdentityDbReady, 'pass');
  assert.equal(artifact.deviceIdentityDbProviderTarget, 'postgresql');
  assert.equal(artifact.deviceIdentityDbUserCreated, true);
  assert.equal(artifact.deviceIdentityDbUserTarget, 'veyviz_device_identity_app');
  assert.equal(artifact.deviceIdentityDbRuntimeProbeSourceImplemented, true);
  assert.equal(artifact.deviceIdentityDbRuntimeProbeMode, 'runtime-read-write-owner-proof');
  assert.deepEqual(artifact.deviceIdentityDbEnvContract, [
    'DEVICE_IDENTITY_DB_URL_FILE',
    'DEVICE_IDENTITY_DB_PASSWORD_FILE',
    'DEVICE_IDENTITY_DB_NAME',
    'DEVICE_IDENTITY_DB_USER',
  ]);
  assert.equal(artifact.deviceIdentityDbSourceStatus, 'runtime-proof');
  assert.equal(artifact.deviceIdentityDbDurablePostgresBackportRequired, false);
  assert.equal(artifact.deviceIdentityDbDurablePostgresBackportCompleted, true);
  assert.equal(artifact.deviceIdentityServicePackageExists, true);
  assert.equal(artifact.deviceIdentityServicePackageBuildPasses, true);
  assert.equal(artifact.deviceIdentityServicePackageTestsPass, true);
  assert.equal(artifact.deviceIdentityDockerfileExists, true);
  assert.equal(artifact.deviceIdentityImageBuildSourceReady, true);
  assert.equal(artifact.deviceIdentityLocalNoPushImageBuildPasses, true);
  assert.equal(
    artifact.deviceIdentityLocalNoPushImageTag,
    'veyviz-local/device-identity-service:codex-source-check',
  );
  assert.equal(artifact.deviceIdentityImagePushed, true);
  assert.equal(
    artifact.deviceIdentityImageTag,
    'asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service:8f204da-12h-postgres',
  );
  assert.equal(artifact.deviceIdentityImmutableDigestCaptured, true);
  assert.equal(
    artifact.deviceIdentityImageDigest,
    'asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/device-identity-service@sha256:d97eafa575c8b178fc94ca4b54499f48256cfd14fb6597808edb389c5e5cbc1a',
  );
  assert.equal(artifact.deviceIdentityLivePreflightExecuted, true);
  assert.equal(artifact.deviceIdentityDeploymentReady, true);
  assert.equal(artifact.deviceIdentitySecretProviderClassCrdAvailable, true);
  assert.equal(artifact.deviceIdentityExternalSecretCrdAvailable, false);
  assert.equal(artifact.deviceIdentityServiceAccountExists, true);
  assert.equal(artifact.deviceIdentityInternalPkiSecretExists, true);
  assert.equal(artifact.deviceIdentitySecretManagerCsiAddonEnabled, true);
  assert.equal(artifact.deviceIdentitySecretManagerCsiDriverName, 'secrets-store-gke.csi.k8s.io');
  assert.equal(artifact.deviceIdentitySecretProviderClassProvider, 'gke');
  assert.equal(artifact.deviceIdentitySecretProviderClassMounted, true);
  assert.equal(artifact.deviceIdentitySecretProviderClassMountedObjectCount, 3);
  assert.equal(artifact.deviceIdentityHealthLive, 'pass');
  assert.equal(artifact.deviceIdentityHealthReady, 'pass');
  assert.equal(artifact.deviceIdentityHealthDeep, 'warn');
  assert.equal(
    artifact.deviceIdentityDbExecutionProof,
    'runtime-proof-postgresql-read-write-owner-proof',
  );
  assert.equal(artifact.deviceIdentityLiveRolloutCommandHealthExecuted, true);
  assert.equal(artifact.deviceIdentityTerraformSecretSourceDefined, true);
  assert.deepEqual(artifact.deviceIdentityTerraformSecretNames, [
    'veyviz-prod-premium-cell-device-identity-db-url',
    'veyviz-prod-premium-cell-device-identity-db-password',
  ]);
  assert.equal(artifact.deviceIdentitySecretAccessBoundToWorkload, true);
  assert.equal(artifact.deviceIdentityHelmWorkloadSourceDefined, true);
  assert.equal(artifact.deviceIdentityHelmSecretProviderClassDefined, true);
  assert.equal(artifact.deviceIdentityHelmServiceRendered, true);
  assert.equal(artifact.deviceIdentityRuntimeBundlesRegenerated, true);
  assert.equal(artifact.leastPrivilegeUsersCreated, true);
  assert.equal(artifact.secretValuesPrinted, false);
  assert.equal(artifact.productionReady, false);
});

test('checker rejects device-identity evidence regression and secret drift', () => {
  expectFailure(
    (artifact) => (artifact.deviceIdentityDbReady = 'blocked'),
    'deviceIdentityDbReady',
  );
  expectFailure(
    (artifact) => (artifact.deviceIdentityDbUserCreated = false),
    'deviceIdentityDbUserCreated',
  );
  expectFailure(
    (artifact) => (artifact.deviceIdentityDbProviderTarget = 'mongodb'),
    'deviceIdentityDbProviderTarget',
  );
  expectFailure(
    (artifact) => (artifact.deviceIdentityDbRuntimeProbeSourceImplemented = false),
    'deviceIdentityDbRuntimeProbeSourceImplemented',
  );
  expectFailure(
    (artifact) => (artifact.deviceIdentityDbDurablePostgresBackportRequired = true),
    'deviceIdentityDbDurablePostgresBackportRequired',
  );
  expectFailure(
    (artifact) => (artifact.deviceIdentityServicePackageExists = false),
    'deviceIdentityServicePackageExists',
  );
  expectFailure(
    (artifact) => (artifact.deviceIdentityDockerfileExists = false),
    'deviceIdentityDockerfileExists',
  );
  expectFailure(
    (artifact) => (artifact.deviceIdentityImageBuildSourceReady = false),
    'deviceIdentityImageBuildSourceReady',
  );
  expectFailure(
    (artifact) => (artifact.deviceIdentityLocalNoPushImageBuildPasses = false),
    'deviceIdentityLocalNoPushImageBuildPasses',
  );
  expectFailure(
    (artifact) => (artifact.deviceIdentityImagePushed = false),
    'deviceIdentityImagePushed',
  );
  expectFailure(
    (artifact) => (artifact.deviceIdentityImmutableDigestCaptured = false),
    'deviceIdentityImmutableDigestCaptured',
  );
  expectFailure(
    (artifact) => (artifact.deviceIdentityServiceAccountExists = false),
    'deviceIdentityServiceAccountExists',
  );
  expectFailure(
    (artifact) => (artifact.deviceIdentityInternalPkiSecretExists = false),
    'deviceIdentityInternalPkiSecretExists',
  );
  expectFailure(
    (artifact) => (artifact.deviceIdentityTerraformSecretSourceDefined = false),
    'deviceIdentityTerraformSecretSourceDefined',
  );
  expectFailure(
    (artifact) => (artifact.deviceIdentityHelmWorkloadSourceDefined = false),
    'deviceIdentityHelmWorkloadSourceDefined',
  );
  expectFailure(
    (artifact) => (artifact.leastPrivilegeUsersCreated = 'partial'),
    'leastPrivilegeUsersCreated',
  );
  expectFailure((artifact) => (artifact.secretValuesPrinted = true), 'secretValuesPrinted');
  expectFailure((artifact) => (artifact.productionReady = true), 'productionReady');
});
