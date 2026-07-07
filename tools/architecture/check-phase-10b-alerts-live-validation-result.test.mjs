import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-10b-alerts-live-validation-result.mjs';
const artifactPath = 'artifacts/architecture/phase-10b-alerts-live-validation-result.json';
const reportPath = 'docs/architecture/phase-10b-alerts-live-validation-result.md';
const alertsHealthPath = 'services/alerts/src/health/alerts-health.controller.ts';
const alertsHealthSpecPath = 'services/alerts/src/health/alerts-health.controller.spec.ts';
const alertsTenantNegativeSpecPath =
  'apps/web/tests/e2e/product-readiness/alerts-tenant-negative.spec.ts';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-10b-${process.pid}-${Date.now()}-${Math.random()}`);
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
      '--tenant-negative-spec',
      alertsTenantNegativeSpecPath,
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

test('Phase 10B files exist', () => {
  for (const filePath of [
    checkerPath,
    artifactPath,
    reportPath,
    alertsHealthPath,
    alertsHealthSpecPath,
    alertsTenantNegativeSpecPath,
  ]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 10B alerts live validation result', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 10B alerts live validation result check passed/);
});

test('artifact records read-only QA health evidence and blockers', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '10B');
  assert.equal(artifact.targetEnvironment, 'non-production');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.dbMutationPerformed, false);
  assert.equal(artifact.secretValuesRead, false);
  assert.equal(artifact.alertsTcpHealth.live.status, 'pass');
  assert.equal(artifact.alertsTcpHealth.ready.status, 'pass');
  assert.equal(artifact.alertsTcpHealth.deep.status, 'warn');
  assert.deepEqual(
    artifact.readinessStatuses.map((status) => status.id),
    [
      'redis-fanout',
      'websocket-route-ownership',
      'notification-provider-readiness',
      'private-media-signing',
      'watchlist-side-effect-readiness',
      'tenant-negative-execution',
    ],
  );
  assert.deepEqual(
    [...new Set(artifact.readinessStatuses.map((status) => status.status))],
    ['blocked'],
  );
});

test('artifact records absent QA surfaces without secret values', () => {
  const artifact = readArtifact();
  assert.equal(artifact.liveRuntimeInventory.apiGatewayDeployment.alertsWebsocketEnabled, false);
  assert.equal(artifact.liveRuntimeInventory.webDeployment.status, 'absent');
  assert.equal(artifact.liveRuntimeInventory.watchlistServiceDeployment.status, 'absent');
  assert.equal(artifact.liveRuntimeInventory.redisService.alertsRedisSecretOrUrlObserved, false);
  assert.equal(artifact.liveRuntimeInventory.publicIngress.status, 'absent');
  assert.doesNotMatch(JSON.stringify(artifact), /redis:\/\/|rediss:\/\/|password=|token=|Bearer /i);
});

test('checker rejects mutation drift, readiness promotion, missing report coverage, and secrets', () => {
  for (const [key, value] of [
    ['liveMutationPerformed', true],
    ['dbMutationPerformed', true],
    ['publicIngressChanged', true],
    ['productionReady', true],
    ['secretValuesRead', true],
    ['operatorApprovedAlertSeeding', true],
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = value)), key);
  }

  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.alertsTcpHealth.deep.status = 'pass')),
    'alertsTcpHealth.deep.status',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.readinessStatuses[0].status = 'ready'),
      ),
    'redis-fanout.status',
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
    (fixture) => writeFileSync(fixture.report, readReport().replace('Redis Fanout', 'Redis')),
    'Redis Fanout',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nredis://example\n`),
    'forbidden fragment',
  );
});
