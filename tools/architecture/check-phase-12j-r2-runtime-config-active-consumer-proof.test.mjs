import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath =
  'tools/architecture/check-phase-12j-r2-runtime-config-active-consumer-proof.mjs';
const artifactPath =
  'artifacts/architecture/phase-12j-r2-runtime-config-active-consumer-proof.json';
const reportPath = 'docs/architecture/phase-12j-r2-runtime-config-active-consumer-proof.md';

function createFixture() {
  const dir = join(tmpdir(), `phase-12j-r2-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, readFileSync(artifactPath, 'utf8'));
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
  return { dir, artifact, report };
}

function mutateArtifact(fixture, mutator) {
  const artifact = JSON.parse(readFileSync(fixture.artifact, 'utf8'));
  mutator(artifact);
  writeFileSync(fixture.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
}

function runChecker(fixture) {
  return spawnSync(
    process.execPath,
    [checkerPath, '--artifact', fixture.artifact, '--report', fixture.report],
    { encoding: 'utf8' },
  );
}

test('Phase 12J-R2 files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 12J-R2 active consumer proof evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 12J-R2 runtime-config active consumer proof passed/);
});

test('checker rejects readiness inflation', () => {
  const fixture = createFixture();
  try {
    mutateArtifact(fixture, (artifact) => {
      artifact.productionReady = true;
    });
    const result = runChecker(fixture);
    assert.notEqual(result.status, 0, 'checker should fail');
    assert.match(`${result.stdout}\n${result.stderr}`, /productionReady/);
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('checker rejects losing durable proof blocker', () => {
  const fixture = createFixture();
  try {
    mutateArtifact(fixture, (artifact) => {
      artifact.durableBackportRequired = false;
      artifact.remainingDurableProofRequired = '';
    });
    const result = runChecker(fixture);
    assert.notEqual(result.status, 0, 'checker should fail');
    assert.match(
      `${result.stdout}\n${result.stderr}`,
      /durableBackportRequired|remainingDurableProofRequired/,
    );
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('checker rejects missing active target coverage', () => {
  const fixture = createFixture();
  try {
    mutateArtifact(fixture, (artifact) => {
      artifact.runtimeConfigActiveTargetsRequested = ['acl', 'processor'];
    });
    const result = runChecker(fixture);
    assert.notEqual(result.status, 0, 'checker should fail');
    assert.match(`${result.stdout}\n${result.stderr}`, /runtimeConfigActiveTargetsRequested/);
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
});
