import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-10c-alerts-runtime-e2e-validation.mjs';
const artifactPath = 'artifacts/architecture/phase-10c-alerts-runtime-e2e-validation.json';
const reportPath = 'docs/architecture/phase-10c-alerts-runtime-e2e-validation.md';
const alertsHealthPath = 'services/alerts/src/health/alerts-health.controller.ts';
const alertsHealthSpecPath = 'services/alerts/src/health/alerts-health.controller.spec.ts';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-10c-${process.pid}-${Date.now()}-${Math.random()}`);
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
    [
      checkerPath,
      '--artifact',
      fixture.artifact,
      '--report',
      fixture.report,
      '--alerts-health',
      alertsHealthPath,
      '--alerts-health-spec',
      alertsHealthSpecPath,
    ],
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

test('Phase 10C files exist', () => {
  for (const filePath of [
    checkerPath,
    artifactPath,
    reportPath,
    alertsHealthPath,
    alertsHealthSpecPath,
  ]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 10C alerts runtime E2E validation', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 10C alerts runtime E2E validation check passed/);
});

test('artifact records required live deployment and health fields', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '10C');
  assert.equal(artifact.projectId, 'veyviz-qa');
  assert.equal(artifact.alertsImageBuiltAndPushed, true);
  assert.equal(artifact.alertsDeploymentPatched, true);
  assert.equal(artifact.alertsRolloutReady, true);
  assert.equal(artifact.alertsHealthLive, 'pass');
  assert.equal(artifact.alertsHealthReady, 'pass');
  assert.equal(artifact.alertsHealthDeep, 'warn');
  assert.equal(artifact.readinessHooksLive, true);
  assert.equal(artifact.productionReady, false);
  assert.match(artifact.alertsImage.digest, /^sha256:[a-f0-9]{64}$/);
  assert.match(artifact.alertsImage.imageByDigest, /@sha256:/);
});

test('artifact records blocked dependency metadata without secret values', () => {
  const artifact = readArtifact();
  assert.equal(artifact.redisFanoutStatus, 'blocked');
  assert.equal(artifact.websocketRouteOwnershipStatus, 'blocked');
  assert.equal(artifact.notificationProviderStatus, 'blocked');
  assert.equal(artifact.privateMediaSigningStatus, 'blocked');
  assert.equal(artifact.watchlistSideEffectStatus, 'blocked');
  assert.deepEqual(
    artifact.dependencyReadiness.map((dependency) => dependency.id),
    [
      'redis-fanout',
      'websocket-route-ownership',
      'notification-provider-readiness',
      'private-media-signing',
      'watchlist-side-effect-readiness',
    ],
  );
  assert.doesNotMatch(JSON.stringify(artifact), /redis:\/\/|rediss:\/\/|password=|token=|Bearer /i);
});

test('checker rejects unsafe mutation drift, false readiness, missing hooks, and secrets', () => {
  for (const [key, value] of [
    ['dbMutationPerformed', true],
    ['alertSeedingPerformed', true],
    ['notificationSent', true],
    ['publicIngressChanged', true],
    ['secretValuesRead', true],
    ['watchlistMutationPerformed', true],
    ['apiGatewayMutationPerformed', true],
    ['productionReady', true],
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = value)), key);
  }

  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.readinessHooksLive = false)),
    'readinessHooksLive',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.alertsTcpHealth.deep.checks = [])),
    'alertsTcpHealth.deep.checks',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.liveRuntimeInventory.apiGatewayDeployment.alertsWebsocketEnabled = true),
      ),
    'alertsWebsocketEnabled',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.redisFanoutStatus = 'ready')),
    'redisFanoutStatus',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, readReport().replace('No Redis credentials were read', '')),
    'No Redis credentials were read',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nredis://example\n`),
    'forbidden fragment',
  );
});
