#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath =
  'tools/architecture/check-phase-11h-p-operations-ledger-outbox-source-adoption.mjs';
const artifactPath =
  'artifacts/architecture/phase-11h-p-operations-ledger-outbox-source-adoption.json';
const reportPath = 'docs/architecture/phase-11h-p-operations-ledger-outbox-source-adoption.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function createFixture() {
  const dir = join(tmpdir(), `phase-11h-p-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 11H-P files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 11H-P outbox source evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 11H-P operations-ledger outbox source adoption check passed/);
});

test('artifact keeps source adoption separate from runtime proof', () => {
  const artifact = readArtifact();
  assert.equal(artifact.statusClass, 'source-ready');
  assert.equal(artifact.liveProofPassed, false);
  assert.equal(artifact.operationsLedgerOutboxImplemented, true);
  assert.equal(artifact.operationsLedgerOutboxRuntimeReplayProofPassed, false);
  assert.equal(artifact.operationsLedgerOutboxPayloadStoredAsDigestOnly, true);
  assert.equal(artifact.operationsLedgerOutboxProviderRegistered, true);
  assert.equal(artifact.operationsLedgerTrafficSwitchChanged, false);
  assert.equal(artifact.productionReady, false);
});

test('checker rejects fake runtime proof and unsafe completion', () => {
  expectFailure((artifact) => (artifact.statusClass = 'runtime-proof'), 'statusClass');
  expectFailure((artifact) => (artifact.liveProofPassed = true), 'liveProofPassed');
  expectFailure(
    (artifact) => (artifact.operationsLedgerOutboxRuntimeReplayProofPassed = true),
    'operationsLedgerOutboxRuntimeReplayProofPassed',
  );
  expectFailure(
    (artifact) => (artifact.operationsLedgerOutboxPayloadStoredAsDigestOnly = false),
    'operationsLedgerOutboxPayloadStoredAsDigestOnly',
  );
  expectFailure(
    (artifact) => (artifact.operationsLedgerTrafficSwitchChanged = true),
    'operationsLedgerTrafficSwitchChanged',
  );
  expectFailure((artifact) => (artifact.productionReady = true), 'productionReady');
});
