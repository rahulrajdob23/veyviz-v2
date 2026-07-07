import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-10a-alerts-e2e-remediation-foundation.mjs';
const artifactPath = 'artifacts/architecture/phase-10a-alerts-e2e-remediation-foundation.json';
const reportPath = 'docs/architecture/phase-10a-alerts-e2e-remediation-foundation.md';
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
  const dir = join(tmpdir(), `phase-10a-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 10A foundation files exist', () => {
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

test('checker passes current Phase 10A alerts remediation foundation', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 10A alerts E2E remediation foundation check passed/);
});

test('artifact records non-live remediation readiness gaps', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '10A');
  assert.equal(artifact.feature, 'alerts');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.dbMutationPerformed, false);
  assert.equal(artifact.publicIngressChanged, false);
  assert.equal(artifact.productionReady, false);
  assert.equal(artifact.runtimeReadinessStatus, 'blocked');
  assert.deepEqual(artifact.readinessGaps.map((gap) => gap.id), [
    'redis-fanout',
    'websocket-route-ownership',
    'notification-provider-proof',
    'private-alert-media-signing',
    'watchlist-side-effect-proof',
  ]);
});

test('artifact names readiness hooks, tenant-negative stubs, and validation commands', () => {
  const artifact = readArtifact();
  assert.deepEqual(artifact.readinessHooks, [
    'services/alerts deep health reports metadata-only redis, websocket, notification, media, and watchlist readiness checks',
    'apps/web product-readiness alerts tenant-negative stubs stay skipped unless non-mutating QA tenant evidence is explicitly enabled',
  ]);
  assert.ok(
    artifact.validationCommands.includes(
      'node --test tools/architecture/check-phase-10a-alerts-e2e-remediation-foundation.test.mjs',
    ),
  );
  assert.ok(
    artifact.validationCommands.includes(
      'pnpm --filter @veyviz/alerts run test -- alerts-health.controller.spec.ts --runInBand',
    ),
  );
});

test('checker rejects drift in mutation boundaries, gaps, hooks, and report coverage', () => {
  for (const [key, value] of [
    ['liveMutationPerformed', true],
    ['dbMutationPerformed', true],
    ['publicIngressChanged', true],
    ['productionReady', true],
    ['runtimeReadinessStatus', 'ready'],
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = value)), key);
  }

  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.readinessGaps = [])),
    'readinessGaps',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.readinessHooks = [])),
    'readinessHooks',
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
