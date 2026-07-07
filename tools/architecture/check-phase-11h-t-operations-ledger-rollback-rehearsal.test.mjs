#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-11h-t-operations-ledger-rollback-rehearsal.mjs';
const artifactPath = 'artifacts/architecture/phase-11h-t-operations-ledger-rollback-rehearsal.json';
const reportPath = 'docs/architecture/phase-11h-t-operations-ledger-rollback-rehearsal.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function createFixture() {
  const dir = join(tmpdir(), `phase-11h-t-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 11H-T files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 11H-T rollback evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 11H-T operations-ledger rollback rehearsal check passed/);
});

test('artifact proves deployment rollback while preserving final blockers', () => {
  const artifact = readArtifact();
  assert.equal(artifact.statusClass, 'runtime-proof');
  assert.equal(artifact.liveProofPassed, true);
  assert.equal(artifact.operationsLedgerRollbackRehearsed, true);
  assert.equal(artifact.operationsLedgerRollbackRolloutReady, true);
  assert.equal(artifact.operationsLedgerForwardRestoreRolloutReady, true);
  assert.equal(artifact.operationsLedgerFinalReadyReplicas, '1/1');
  assert.equal(artifact.operationsLedgerHealthDeep, 'pass');
  assert.equal(artifact.dbMutationPerformed, false);
  assert.equal(artifact.operationsLedgerDataRecoveryRehearsed, false);
  assert.equal(artifact.helmAppliedStateReconciled, false);
  assert.equal(artifact.productionReady, false);
});

test('checker rejects fake recovery, reconciliation, or production completion', () => {
  expectFailure(
    (artifact) => (artifact.operationsLedgerRollbackRehearsed = false),
    'operationsLedgerRollbackRehearsed',
  );
  expectFailure(
    (artifact) => (artifact.operationsLedgerForwardRestoreRolloutReady = false),
    'operationsLedgerForwardRestoreRolloutReady',
  );
  expectFailure(
    (artifact) => (artifact.operationsLedgerHealthDeep = 'warn'),
    'operationsLedgerHealthDeep',
  );
  expectFailure((artifact) => (artifact.dbMutationPerformed = true), 'dbMutationPerformed');
  expectFailure(
    (artifact) => (artifact.operationsLedgerDataRecoveryRehearsed = true),
    'operationsLedgerDataRecoveryRehearsed',
  );
  expectFailure(
    (artifact) => (artifact.helmAppliedStateReconciled = true),
    'helmAppliedStateReconciled',
  );
  expectFailure((artifact) => (artifact.productionReady = true), 'productionReady');
});
