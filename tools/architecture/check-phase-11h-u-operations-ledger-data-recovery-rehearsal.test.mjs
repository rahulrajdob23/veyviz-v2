#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath =
  'tools/architecture/check-phase-11h-u-operations-ledger-data-recovery-rehearsal.mjs';
const artifactPath =
  'artifacts/architecture/phase-11h-u-operations-ledger-data-recovery-rehearsal.json';
const reportPath = 'docs/architecture/phase-11h-u-operations-ledger-data-recovery-rehearsal.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function createFixture() {
  const dir = join(tmpdir(), `phase-11h-u-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 11H-U files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 11H-U data recovery evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 11H-U operations-ledger data recovery rehearsal check passed/);
});

test('artifact proves synthetic recovery while preserving final blockers', () => {
  const artifact = readArtifact();
  assert.equal(artifact.statusClass, 'runtime-proof');
  assert.equal(artifact.liveProofPassed, true);
  assert.equal(artifact.operationsLedgerDataRecoveryRehearsed, true);
  assert.equal(artifact.operationsLedgerRecoveryPayloadStoredAsDigestOnly, true);
  assert.equal(artifact.operationsLedgerRecoveryRestoredDigestVerified, true);
  assert.equal(artifact.operationsLedgerRecoveryCleanupPerformed, true);
  assert.equal(artifact.operationsLedgerPostRecoveryInventoryTotalRows, 0);
  assert.equal(artifact.rawTenantPayloadsRead, false);
  assert.equal(artifact.helmAppliedStateReconciled, false);
  assert.equal(artifact.productionReady, false);
});

test('checker rejects fake recovery safety, reconciliation, or production completion', () => {
  expectFailure(
    (artifact) => (artifact.operationsLedgerDataRecoveryRehearsed = false),
    'operationsLedgerDataRecoveryRehearsed',
  );
  expectFailure(
    (artifact) => (artifact.operationsLedgerRecoveryPayloadStoredAsDigestOnly = false),
    'operationsLedgerRecoveryPayloadStoredAsDigestOnly',
  );
  expectFailure(
    (artifact) => (artifact.operationsLedgerRecoveryRestoredDigestVerified = false),
    'operationsLedgerRecoveryRestoredDigestVerified',
  );
  expectFailure(
    (artifact) => (artifact.operationsLedgerPostRecoveryInventoryTotalRows = 1),
    'operationsLedgerPostRecoveryInventoryTotalRows',
  );
  expectFailure((artifact) => (artifact.rawTenantPayloadsRead = true), 'rawTenantPayloadsRead');
  expectFailure(
    (artifact) => (artifact.helmAppliedStateReconciled = true),
    'helmAppliedStateReconciled',
  );
  expectFailure((artifact) => (artifact.productionReady = true), 'productionReady');
});
