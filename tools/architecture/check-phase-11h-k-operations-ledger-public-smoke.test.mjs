#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-11h-k-operations-ledger-public-smoke.mjs';
const artifactPath = 'artifacts/architecture/phase-11h-k-operations-ledger-public-smoke.json';
const reportPath = 'docs/architecture/phase-11h-k-operations-ledger-public-smoke.md';
const specPath = 'apps/web/tests/e2e/product-readiness/operations-ledger-public-smoke.spec.ts';

function fixture() {
  const dir = join(tmpdir(), `phase-11h-k-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  const spec = join(dir, 'spec.ts');
  writeFileSync(artifact, readFileSync(artifactPath, 'utf8'));
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
  writeFileSync(spec, readFileSync(specPath, 'utf8'));
  return { dir, artifact, report, spec };
}

function run(fix) {
  return spawnSync(
    process.execPath,
    [checkerPath, '--artifact', fix.artifact, '--report', fix.report, '--spec', fix.spec],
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

test('Phase 11H-K files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath, specPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current operations-ledger public smoke evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 11H-K operations-ledger public smoke check passed/);
});

test('checker rejects failed smoke, bypasses, or overclaiming architecture completion', () => {
  for (const [field, value] of [
    ['productionReady', true],
    ['operationsLedgerPublicRouteSmokeStatus', 'fail'],
    ['tenantASmokeStatus', 'fail'],
    ['tenantBSmokeStatus', 'fail'],
    ['legalAcceptanceSatisfiedThroughRealApi', false],
    ['writeMethodsUsedOutsideLegalAcceptance', true],
    ['webHtml404Observed', true],
    ['oidcMismatchObserved', true],
    ['legalPreconditionObserved', true],
    ['operationsLedgerPrivateDbRuntimeOwnership', 'pass'],
    ['operationsLedgerDataMigrationPerformed', true],
    ['operationsLedgerOutboxImplemented', true],
    ['secretValuesPrinted', true],
    ['tokensPrinted', true],
    ['storageStatesCommitted', true],
  ]) {
    expectFailure((fix) => {
      const artifact = JSON.parse(readFileSync(fix.artifact, 'utf8'));
      artifact[field] = value;
      writeFileSync(fix.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
    }, field);
  }
});

test('checker requires all read-only operations-ledger route permissions', () => {
  expectFailure((fix) => {
    const artifact = JSON.parse(readFileSync(fix.artifact, 'utf8'));
    artifact.iamReadOnlyPermissions = artifact.iamReadOnlyPermissions.filter(
      (permission) => permission !== 'operations.rules.read',
    );
    writeFileSync(fix.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
  }, 'iamReadOnlyPermissions');
});

test('checker rejects storage-state usage and secret-looking fragments', () => {
  expectFailure((fix) => {
    writeFileSync(fix.spec, `${readFileSync(fix.spec, 'utf8')}\nstorageState: 'x'\n`);
  }, 'storage-state');
  expectFailure((fix) => {
    writeFileSync(fix.report, `${readFileSync(fix.report, 'utf8')}\nBearer example\n`);
  }, 'forbidden fragment');
});
