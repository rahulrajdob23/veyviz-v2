import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-8f-analytics-lpr-ledger-split-reality-check.mjs';
const artifactPath = 'artifacts/architecture/phase-8f-analytics-lpr-ledger-split-reality-check.json';
const reportPath = 'docs/architecture/phase-8f-analytics-lpr-ledger-split-reality-check.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-8f-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 8F files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 8F reality check', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 8F analytics LPR ledger split reality check passed/);
});

test('artifact records required phase boundaries and target services', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '8F');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.sourceMutationPerformed, false);
  assert.equal(artifact.productionReady, false);
  assert.deepEqual(artifact.targetServices, [
    'analytics-core-service',
    'lpr-service',
    'operations-ledger-service',
  ]);
});

test('artifact maps required routes, commands, models, and streams', () => {
  const artifact = readArtifact();
  assert.ok(artifact.domains.analyticsCore.routes.includes('GET /api/analytics/perimeters'));
  assert.ok(artifact.domains.analyticsCore.commands.includes('analytics.perimeters'));
  assert.ok(
    artifact.domains.analyticsCore.redisStreams.includes(
      'analytics:perimeter via PERIMETER_STREAM_KEY',
    ),
  );
  assert.ok(artifact.domains.lpr.routes.includes('POST /api/lpr/recognitions'));
  assert.ok(artifact.domains.lpr.commands.includes('analytics.lpr_recognitions.ingest'));
  assert.ok(artifact.domains.lpr.models.includes('LprVisitSessionEntity -> lpr_visit_sessions'));
  assert.ok(artifact.domains.operationsLedger.routes.includes('GET /api/operations-ledger/events'));
  assert.ok(artifact.domains.operationsLedger.commands.includes('operations.ledger.events'));
  assert.ok(
    artifact.domains.operationsLedger.models.includes(
      'OperationsLedgerEventEntity -> operations_ledger_events',
    ),
  );
});

test('checker rejects live mutation, source mutation, production readiness, and target drift', () => {
  for (const key of ['liveMutationPerformed', 'sourceMutationPerformed', 'productionReady']) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.targetServices = [])),
    'targetServices',
  );
});

test('checker rejects missing required route, command, model, stream, and ownership evidence', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.domains.lpr.routes = artifact.domains.lpr.routes.filter(
          (route) => route !== 'POST /api/lpr/recognitions',
        );
      }),
    'POST /api/lpr/recognitions',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.domains.operationsLedger.commands = [];
      }),
    'operations.ledger.events',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.domains.analyticsCore.redisStreams = [];
      }),
    'analytics:perimeter',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.ownershipViolations = [])),
    'ownershipViolations',
  );
});

test('checker rejects report gaps and secret-looking fragments', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replace('Current Operations Ledger Surface', 'Current Ledger Surface'),
      ),
    'Current Operations Ledger Surface',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});
