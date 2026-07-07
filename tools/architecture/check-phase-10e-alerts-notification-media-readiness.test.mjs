import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-10e-alerts-notification-media-readiness.mjs';
const artifactPath = 'artifacts/architecture/phase-10e-alerts-notification-media-readiness.json';
const reportPath = 'docs/architecture/phase-10e-alerts-notification-media-readiness.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-10e-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 10E files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 10E alerts notification/media evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 10E alerts notification\/media readiness check passed/);
});

test('artifact records notification closed and media signing honestly blocked', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '10E');
  assert.equal(artifact.notificationProviderConfigured, true);
  assert.equal(artifact.notificationProviderMode, 'qa-no-send-metadata-only');
  assert.equal(artifact.privateMediaBucketCreated, true);
  assert.equal(artifact.privateMediaSigningConfigured, false);
  assert.equal(artifact.alertsHealthLive, 'pass');
  assert.equal(artifact.alertsHealthReady, 'pass');
  assert.equal(artifact.alertsHealthDeep, 'warn');

  const deepChecks = new Map(
    artifact.alertsTcpHealth.deep.checks.map((check) => [check.name, check.status]),
  );
  assert.equal(deepChecks.get('alerts.notification.deep'), 'pass');
  assert.equal(deepChecks.get('alerts.media-signing.deep'), 'warn');

  const dependencies = new Map(
    artifact.dependencyReadiness.map((dependency) => [dependency.id, dependency]),
  );
  assert.equal(dependencies.get('notification-provider-readiness').status, 'pass');
  assert.equal(dependencies.get('private-media-signing').status, 'blocked');
  assert.match(dependencies.get('private-media-signing').blocker, /Workload Identity/);
});

test('artifact records no send, no object proof, and no public exposure', () => {
  const artifact = readArtifact();
  assert.equal(artifact.notificationSent, false);
  assert.equal(artifact.liveRuntimeInventory.alertsBucket.objectMutationPerformed, false);
  assert.equal(artifact.liveRuntimeInventory.alertsBucket.objectReadPerformed, false);
  assert.equal(artifact.liveRuntimeInventory.alertsBucket.signedUrlGenerated, false);
  assert.equal(artifact.liveRuntimeInventory.alertsBucket.publicMediaExposure, false);
  assert.equal(artifact.liveRuntimeInventory.alertsServiceDeployment.serviceType, 'ClusterIP');
  assert.equal(
    artifact.liveRuntimeInventory.alertsServiceDeployment.workloadIdentityAnnotationPresent,
    false,
  );
  assert.equal(artifact.publicIngressCreated, false);
  assert.equal(artifact.publicIngressChanged, false);
  assert.doesNotMatch(JSON.stringify(artifact), /mongodb:\/\/|password=|token=|Bearer /i);
});

test('checker rejects unsafe mutation drift, false readiness, missing proof, and secrets', () => {
  for (const [key, value] of [
    ['dbMutationPerformed', true],
    ['alertSeedingPerformed', true],
    ['notificationSent', true],
    ['publicIngressCreated', true],
    ['publicIngressChanged', true],
    ['secretValuesRead', true],
    ['productionReady', true],
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = value)), key);
  }

  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.notificationProviderConfigured = false)),
    'notificationProviderConfigured',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.privateMediaSigningConfigured = true)),
    'privateMediaSigningConfigured',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.dependencyReadiness.find(
            (dependency) => dependency.id === 'private-media-signing',
          ).status = 'pass'),
      ),
    'private-media-signing',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.liveRuntimeInventory.alertsBucket.signedUrlGenerated = true),
      ),
    'signedUrlGenerated',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, readReport().replace('Rollback if needed', '')),
    'Rollback if needed',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nmongodb://example\n`),
    'forbidden fragment',
  );
});
