import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-8e-alerts-feature-architecture-validation.mjs';
const artifactPath = 'artifacts/architecture/phase-8e-alerts-feature-architecture-validation.json';
const reportPath = 'docs/architecture/phase-8e-alerts-feature-architecture-validation.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-8e-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 8E files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 8E alerts architecture validation', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 8E alerts feature architecture validation check passed/);
});

test('artifact records required read-only alerts architecture boundaries', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '8E');
  assert.equal(artifact.feature, 'alerts');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.owningService, 'alerts');
  assert.equal(artifact.e2eCoverage, 'partial');
  assert.equal(artifact.runtimeStatus, 'blocked');
  assert.equal(artifact.productionReady, false);
});

test('artifact maps API routes, gateway controllers, models, links, and tenant checks', () => {
  const artifact = readArtifact();
  assert.deepEqual(artifact.apiRoutes, [
    'GET /api/alerts',
    'GET /api/alerts/taxonomy',
    'GET /api/alerts/stats',
    'POST /api/alerts',
    'GET /api/alert-types',
    'POST /api/alert-types',
    'POST /api/alert-types/load-defaults',
    'PATCH /api/alert-types/:id',
    'DELETE /api/alert-types/:id',
    'POST /api/media/alerts',
    'POST /api/ws/ticket scope=alerts',
    'WS /ws/alerts',
  ]);
  assert.deepEqual(artifact.gatewayControllers, [
    'AlertsController',
    'AlertTypesController',
    'MediaController',
    'WsTicketController',
  ]);
  assert.deepEqual(artifact.modelsUsed, [
    'AlertEntity alerts',
    'AlertTypeEntity alert_types',
    'CameraEntity cameras',
    'AgentEntity agents',
    'ZoneEntity zones',
    'alerts_daily rollup collection',
  ]);
  assert.deepEqual(artifact.crossFeatureLinks, [
    'dashboard',
    'recordings',
    'watchlist',
    'topology',
    'notifications',
  ]);
  assert.ok(artifact.tenantChecks.length >= 6);
});

test('checker rejects mutation, readiness, route, and ownership drift', () => {
  for (const [key, value] of [
    ['liveMutationPerformed', true],
    ['owningService', 'api-gateway'],
    ['e2eCoverage', 'none'],
    ['runtimeStatus', 'ready'],
    ['productionReady', true],
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = value)), key);
  }
  expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact.apiRoutes = [])), 'apiRoutes');
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.gatewayControllers = [])),
    'gatewayControllers',
  );
});

test('checker rejects missing findings, remediation, report coverage, and secret fragments', () => {
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.architectureRisks = [])),
    'architectureRisks',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.requiredRemediation = [])),
    'requiredRemediation',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(fixture.report, readReport().replace('Realtime Fanout', 'Realtime')),
    'Realtime Fanout',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});
