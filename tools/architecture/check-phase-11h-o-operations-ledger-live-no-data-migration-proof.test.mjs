#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath =
  'tools/architecture/check-phase-11h-o-operations-ledger-live-no-data-migration-proof.mjs';
const artifactPath =
  'artifacts/architecture/phase-11h-o-operations-ledger-live-no-data-migration-proof.json';
const reportPath =
  'docs/architecture/phase-11h-o-operations-ledger-live-no-data-migration-proof.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function createFixture() {
  const dir = join(tmpdir(), `phase-11h-o-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 11H-O files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 11H-O live no-data inventory proof', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /Phase 11H-O operations-ledger live no-data migration proof check passed/,
  );
});

test('artifact records live no-data inventory proof without clearing blockers', () => {
  const artifact = readArtifact();
  assert.equal(artifact.statusClass, 'runtime-proof');
  assert.equal(artifact.liveProofPassed, true);
  assert.equal(artifact.manualDriftRemaining, true);
  assert.equal(artifact.durableBackportRequired, true);
  assert.equal(artifact.liveMutationType, 'diagnostic-only');
  assert.equal(artifact.runtimeInventoryExecuted, true);
  assert.equal(artifact.runtimeInventoryTotalRows, 0);
  assert.equal(artifact.runtimeInventoryStatus, 'pass-no-data');
  assert.equal(artifact.customerDataMigrationRequired, false);
  assert.equal(artifact.operationsLedgerDataMigrationPerformed, false);
  assert.equal(artifact.operationsLedgerOutboxImplemented, false);
  assert.equal(artifact.operationsLedgerRollbackRehearsed, false);
  assert.equal(artifact.operationsLedgerDataRecoveryRehearsed, false);
  assert.equal(artifact.secretValuesPrinted, false);
  assert.equal(artifact.dbConnectionStringPrinted, false);
  assert.equal(artifact.productionReady, false);
});

test('checker rejects fake completion and unsafe evidence', () => {
  expectFailure(
    (artifact) => (artifact.runtimeInventoryTotalRows = 1),
    'runtimeInventoryTotalRows',
  );
  expectFailure(
    (artifact) => (artifact.customerDataMigrationRequired = true),
    'customerDataMigrationRequired',
  );
  expectFailure(
    (artifact) => (artifact.operationsLedgerOutboxImplemented = true),
    'operationsLedgerOutboxImplemented',
  );
  expectFailure(
    (artifact) => (artifact.operationsLedgerRollbackRehearsed = true),
    'operationsLedgerRollbackRehearsed',
  );
  expectFailure(
    (artifact) => (artifact.durableBackportRequired = false),
    'durableBackportRequired',
  );
  expectFailure((artifact) => (artifact.secretValuesPrinted = true), 'secretValuesPrinted');
  expectFailure((artifact) => (artifact.productionReady = true), 'productionReady');
});
