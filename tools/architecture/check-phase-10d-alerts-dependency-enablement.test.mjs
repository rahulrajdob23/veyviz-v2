import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-10d-alerts-dependency-enablement.mjs';
const artifactPath = 'artifacts/architecture/phase-10d-alerts-dependency-enablement.json';
const reportPath = 'docs/architecture/phase-10d-alerts-dependency-enablement.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-10d-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 10D files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 10D alerts dependency enablement evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 10D alerts dependency enablement check passed/);
});

test('artifact records required result fields and improved alerts deep health', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '10D');
  assert.equal(artifact.alertsRedisFanoutConfigured, true);
  assert.equal(artifact.alertsWebsocketRouteOwnershipConfigured, true);
  assert.equal(artifact.watchlistTargetConfiguredOrExplicitlyBlocked, true);
  assert.equal(artifact.notificationProviderConfiguredOrExplicitlyBlocked, true);
  assert.equal(artifact.privateMediaSigningConfiguredOrExplicitlyBlocked, true);
  assert.equal(artifact.alertsDeepHealthImproved, true);
  assert.equal(artifact.alertsHealthLive, 'pass');
  assert.equal(artifact.alertsHealthReady, 'pass');
  assert.equal(artifact.alertsHealthDeep, 'warn');
  assert.equal(artifact.publicIngressCreated, false);
  assert.equal(artifact.productionReady, false);
  const deepChecks = new Map(
    artifact.alertsTcpHealth.deep.checks.map((check) => [check.name, check.status]),
  );
  assert.equal(deepChecks.get('alerts.redis-fanout.deep'), 'pass');
  assert.equal(deepChecks.get('alerts.watchlist-side-effect.deep'), 'pass');
});

test('artifact records websocket ownership without auth shortcut or tenant bypass', () => {
  const artifact = readArtifact();
  assert.equal(artifact.gatewayHealth.alertsWebsocketEnabled, true);
  assert.equal(artifact.gatewayHealth.routeGroups, 'core,alerts,reports');
  assert.equal(artifact.gatewayHealth.websocketOwnershipProbe.status, 'pass');
  assert.match(artifact.gatewayHealth.websocketOwnershipProbe.response, /403/);
  assert.equal(artifact.gatewayHealth.websocketOwnershipProbe.authShortcutUsed, false);
  assert.equal(artifact.gatewayHealth.websocketOwnershipProbe.tenantBypassUsed, false);
});

test('artifact records honest notification and media signing blockers', () => {
  const artifact = readArtifact();
  const dependencies = new Map(
    artifact.dependencyReadiness.map((dependency) => [dependency.id, dependency]),
  );
  assert.equal(dependencies.get('notification-provider-readiness').status, 'blocked');
  assert.equal(dependencies.get('private-media-signing').status, 'blocked');
  assert.match(dependencies.get('notification-provider-readiness').blocker, /No approved QA/);
  assert.match(dependencies.get('private-media-signing').blocker, /No approved QA/);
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
    ['watchlistMutationPerformed', true],
    ['productionReady', true],
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = value)), key);
  }

  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.alertsDeepHealthImproved = false)),
    'alertsDeepHealthImproved',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.gatewayHealth.websocketOwnershipProbe.authShortcutUsed = true),
      ),
    'auth shortcut',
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
    (fixture) => writeFileSync(fixture.report, readReport().replace('Rollback if needed', '')),
    'Rollback if needed',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nmongodb://example\n`),
    'forbidden fragment',
  );
});
