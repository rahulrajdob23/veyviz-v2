#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12r-legal-rollback-rehearsal.mjs';
const artifactPath = 'artifacts/architecture/phase-12r-legal-rollback-rehearsal.json';
const reportPath = 'docs/architecture/phase-12r-legal-rollback-rehearsal.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function createFixture() {
  const dir = join(tmpdir(), `phase-12r-legal-rollback-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
  return { dir, artifact, report };
}

function expectFailure(mutator, expectedFragment) {
  const fixture = createFixture();
  try {
    const artifact = JSON.parse(readFileSync(fixture.artifact, 'utf8'));
    mutator(artifact);
    writeFileSync(fixture.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
    const result = spawnSync(
      process.execPath,
      [checkerPath, '--artifact', fixture.artifact, '--report', fixture.report],
      { encoding: 'utf8' },
    );
    assert.notEqual(result.status, 0, 'checker should fail');
    assert.match(`${result.stdout}\n${result.stderr}`, new RegExp(expectedFragment));
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
}

test('Phase 12R legal rollback files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 12R legal rollback evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 12R legal rollback rehearsal check passed/);
});

test('artifact proves rollback while preserving final blockers', () => {
  const artifact = readArtifact();
  assert.equal(artifact.statusClass, 'runtime-proof');
  assert.equal(artifact.liveProofPassed, true);
  assert.equal(artifact.legalRollbackRehearsed, true);
  assert.equal(artifact.rollbackCreatedNewRevision, true);
  assert.equal(artifact.legalRolloutReadyAfterRollback, true);
  assert.equal(artifact.legalHealthLiveAfterRollback, 'pass');
  assert.equal(artifact.legalHealthReadyAfterRollback, 'pass');
  assert.equal(artifact.legalHealthDeepAfterRollback, 'pass');
  assert.equal(artifact.legalDataRecoveryRehearsalCarriedForward, true);
  assert.equal(artifact.helmAppliedStateReconciled, false);
  assert.equal(artifact.productionReady, false);
});

test('checker rejects fake rollback safety, reconciliation, or production completion', () => {
  expectFailure((artifact) => (artifact.legalRollbackRehearsed = false), 'legalRollbackRehearsed');
  expectFailure(
    (artifact) => (artifact.rollbackCreatedNewRevision = false),
    'rollbackCreatedNewRevision',
  );
  expectFailure(
    (artifact) => (artifact.legalRolloutReadyAfterRollback = false),
    'legalRolloutReadyAfterRollback',
  );
  expectFailure(
    (artifact) => (artifact.legalHealthDeepAfterRollback = 'warn'),
    'legalHealthDeepAfterRollback',
  );
  expectFailure(
    (artifact) => (artifact.helmAppliedStateReconciled = true),
    'helmAppliedStateReconciled',
  );
  expectFailure((artifact) => (artifact.productionReady = true), 'productionReady');
});
