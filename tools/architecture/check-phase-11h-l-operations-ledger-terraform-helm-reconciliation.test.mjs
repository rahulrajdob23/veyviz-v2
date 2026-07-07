#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath =
  'tools/architecture/check-phase-11h-l-operations-ledger-terraform-helm-reconciliation.mjs';
const artifactPath =
  'artifacts/architecture/phase-11h-l-operations-ledger-terraform-helm-reconciliation.json';
const reportPath =
  'docs/architecture/phase-11h-l-operations-ledger-terraform-helm-reconciliation.md';

function fixture() {
  const dir = join(tmpdir(), `phase-11h-l-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, readFileSync(artifactPath, 'utf8'));
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
  return { dir, artifact, report };
}

function run(fix) {
  return spawnSync(
    process.execPath,
    [checkerPath, '--artifact', fix.artifact, '--report', fix.report],
    { encoding: 'utf8' },
  );
}

function expectFailure(mutator, expectedFragment) {
  const fix = fixture();
  try {
    mutator(fix);
    const result = run(fix);
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}\n${result.stderr}`, new RegExp(expectedFragment));
  } finally {
    rmSync(fix.dir, { recursive: true, force: true });
  }
}

test('Phase 11H-L files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current operations-ledger Terraform/Helm reconciliation evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /Phase 11H-L operations-ledger Terraform\/Helm reconciliation check passed/,
  );
});

test('checker rejects fake runtime completion claims', () => {
  for (const [field, value] of [
    ['productionReady', true],
    ['liveMutationPerformed', true],
    ['dbMutationPerformed', true],
    ['operationsLedgerPrivateDbRuntimeOwnership', 'pass'],
    ['operationsLedgerDataMigrationPerformed', true],
    ['operationsLedgerOutboxImplemented', true],
    ['secretValuesPrinted', true],
    ['storageStatesCommitted', true],
  ]) {
    expectFailure((fix) => {
      const artifact = JSON.parse(readFileSync(fix.artifact, 'utf8'));
      artifact[field] = value;
      writeFileSync(fix.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
    }, field);
  }
});

test('checker rejects report gaps and secret-looking fragments', () => {
  expectFailure((fix) => {
    writeFileSync(
      fix.report,
      readFileSync(fix.report, 'utf8').replace('productionReady=false', ''),
    );
  }, 'productionReady=false');

  expectFailure((fix) => {
    writeFileSync(fix.report, `${readFileSync(fix.report, 'utf8')}\nBearer example\n`);
  }, 'forbidden fragment');
});
