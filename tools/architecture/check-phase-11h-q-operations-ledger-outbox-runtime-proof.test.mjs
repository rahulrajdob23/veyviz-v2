#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath =
  'tools/architecture/check-phase-11h-q-operations-ledger-outbox-runtime-proof.mjs';
const artifactPath =
  'artifacts/architecture/phase-11h-q-operations-ledger-outbox-runtime-proof.json';
const reportPath = 'docs/architecture/phase-11h-q-operations-ledger-outbox-runtime-proof.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function createFixture() {
  const dir = join(tmpdir(), `phase-11h-q-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 11H-Q files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 11H-Q outbox runtime evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 11H-Q operations-ledger outbox runtime proof check passed/);
});

test('artifact proves runtime outbox replay while preserving final blockers', () => {
  const artifact = readArtifact();
  assert.equal(artifact.statusClass, 'runtime-proof');
  assert.equal(artifact.liveProofPassed, true);
  assert.equal(artifact.operationsLedgerOutboxRuntimeReplayProofPassed, true);
  assert.equal(artifact.operationsLedgerOutboxSyntheticEventPublished, true);
  assert.equal(artifact.operationsLedgerOutboxIdempotentDuplicatePrevented, true);
  assert.equal(artifact.operationsLedgerOutboxSyntheticCleanupPerformed, true);
  assert.equal(artifact.operationsLedgerOutboxPayloadStoredAsDigestOnly, true);
  assert.equal(artifact.operationsLedgerHelmSourceBackported, true);
  assert.equal(
    artifact.operationsLedgerHelmSourceDigest,
    'sha256:ac01710ffbabd79bc8e2db7ef60acd6a8016820252275b3fe38b9ebac97f8365',
  );
  assert.equal(artifact.operationsLedgerHelmAppliedProofPassed, false);
  assert.equal(artifact.manualDriftRemaining, true);
  assert.equal(artifact.durableBackportRequired, true);
  assert.equal(artifact.helmAppliedStateReconciled, false);
  assert.equal(artifact.operationsLedgerRollbackRehearsed, false);
  assert.equal(artifact.operationsLedgerDataRecoveryRehearsed, false);
  assert.equal(artifact.productionReady, false);
});

test('checker rejects fake completion and unsafe evidence changes', () => {
  expectFailure((artifact) => (artifact.statusClass = 'source-ready'), 'statusClass');
  expectFailure((artifact) => (artifact.liveProofPassed = false), 'liveProofPassed');
  expectFailure(
    (artifact) => (artifact.operationsLedgerOutboxRuntimeReplayProofPassed = false),
    'operationsLedgerOutboxRuntimeReplayProofPassed',
  );
  expectFailure(
    (artifact) => (artifact.operationsLedgerOutboxSyntheticCleanupPerformed = false),
    'operationsLedgerOutboxSyntheticCleanupPerformed',
  );
  expectFailure(
    (artifact) => (artifact.operationsLedgerOutboxPayloadStoredAsDigestOnly = false),
    'operationsLedgerOutboxPayloadStoredAsDigestOnly',
  );
  expectFailure((artifact) => (artifact.manualDriftRemaining = false), 'manualDriftRemaining');
  expectFailure(
    (artifact) => (artifact.operationsLedgerHelmSourceBackported = false),
    'operationsLedgerHelmSourceBackported',
  );
  expectFailure(
    (artifact) => (artifact.operationsLedgerHelmAppliedProofPassed = true),
    'operationsLedgerHelmAppliedProofPassed',
  );
  expectFailure(
    (artifact) => (artifact.durableBackportRequired = false),
    'durableBackportRequired',
  );
  expectFailure(
    (artifact) => (artifact.helmAppliedStateReconciled = true),
    'helmAppliedStateReconciled',
  );
  expectFailure(
    (artifact) => (artifact.operationsLedgerRollbackRehearsed = true),
    'operationsLedgerRollbackRehearsed',
  );
  expectFailure((artifact) => (artifact.productionReady = true), 'productionReady');
});
