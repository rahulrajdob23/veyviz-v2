import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-11a-analytics-lpr-ledger-split-foundation.mjs';
const artifactPath = 'artifacts/architecture/phase-11a-analytics-lpr-ledger-split-foundation.json';
const reportPath = 'docs/architecture/phase-11a-analytics-lpr-ledger-split-foundation.md';

const expectedControllers = [
  'services/analytics/src/domains/analytics-core/analytics-core.controller.ts',
  'services/analytics/src/domains/lpr/lpr.controller.ts',
  'services/analytics/src/domains/operations-ledger/operations-ledger.controller.ts',
];

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-11a-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 11A files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath, ...expectedControllers]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 11A split foundation', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 11A analytics LPR ledger split foundation passed/);
});

test('artifact records source-only internal module extraction boundaries', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '11A');
  assert.equal(artifact.objective, 'analytics-lpr-ledger-split-foundation');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.routeChangesPerformed, false);
  assert.equal(artifact.dbChangePerformed, false);
  assert.equal(artifact.redisStreamMutationPerformed, false);
  assert.deepEqual(
    artifact.internalModules.map((module) => module.name),
    ['analytics-core', 'lpr', 'operations-ledger'],
  );
});

test('artifact preserves compatibility command names and target ownership', () => {
  const artifact = readArtifact();
  const lpr = artifact.internalModules.find((module) => module.name === 'lpr');
  const ledger = artifact.internalModules.find((module) => module.name === 'operations-ledger');
  assert.equal(lpr.owner, 'lpr-service');
  assert.ok(lpr.compatibilityCommands.includes('analytics.lpr_recognitions.ingest'));
  assert.equal(ledger.owner, 'operations-ledger-service');
  assert.ok(ledger.compatibilityCommands.includes('operations.ledger.events'));
});

test('checker rejects boundary drift and mutation flags', () => {
  for (const key of [
    'liveMutationPerformed',
    'routeChangesPerformed',
    'dbChangePerformed',
    'redisStreamMutationPerformed',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.internalModules = [])),
    'internalModules',
  );
});

test('checker rejects missing compatibility commands, guardrails, report gaps, and secrets', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.internalModules[1].compatibilityCommands = [];
      }),
    'analytics.lpr_recognitions.ingest',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.guardrails = [])),
    'guardrails',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replace('No Route, DB, Or Redis Change', 'No Runtime Change'),
      ),
    'No Route, DB, Or Redis Change',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});
