import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath =
  'tools/architecture/check-phase-11i-analytics-dashboard-read-model-ownership.mjs';
const artifactPath =
  'artifacts/architecture/phase-11i-analytics-dashboard-read-model-ownership.json';
const reportPath = 'docs/architecture/phase-11i-analytics-dashboard-read-model-ownership.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-11i-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 11I files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 11I dashboard read-model ownership', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 11I analytics dashboard read-model ownership passed/);
});

test('artifact records analytics-core ownership and no final readiness claim', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '11I');
  assert.equal(artifact.dashboardReadModelOwner, 'analytics-core');
  assert.equal(artifact.gatewayDashboardRoutesTargetAnalytics, true);
  assert.equal(artifact.topologyDashboardSourcePreserved, true);
  assert.equal(artifact.productionReady, false);
});

test('checker rejects drift in owner, routing, and report guardrails', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.dashboardReadModelOwner = 'topology-service';
      }),
    'dashboardReadModelOwner',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.gatewayDashboardRoutesTargetAnalytics = false;
      }),
    'gatewayDashboardRoutesTargetAnalytics',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replace('Gateway Dashboard Routing', 'Gateway Routing'),
      ),
    'Gateway Dashboard Routing',
  );
});
