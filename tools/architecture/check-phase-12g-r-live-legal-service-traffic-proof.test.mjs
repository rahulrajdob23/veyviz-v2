#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12g-r-live-legal-service-traffic-proof.mjs';
const artifactPath = 'artifacts/architecture/phase-12g-r-live-legal-service-traffic-proof.json';
const reportPath = 'docs/architecture/phase-12g-r-live-legal-service-traffic-proof.md';

function fixture() {
  const dir = join(tmpdir(), `phase-12g-r-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 12G-R files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current live legal proof', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 12G-R live legal service traffic proof passed/);
});

test('checker rejects fake readiness and bypass drift', () => {
  for (const [field, value] of [
    ['productionReady', true],
    ['authDisabled', true],
    ['tenantSemanticShortcutAdded', true],
    ['legalServiceTargetUsed', false],
    ['tenantALegalAcceptanceSatisfied', false],
    ['tenantBLegalAcceptanceSatisfied', false],
    ['legalPreconditionObservedAfterAcceptance', true],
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

test('checker rejects mutable image evidence and secret-looking fragments', () => {
  expectFailure((fix) => {
    const artifact = JSON.parse(readFileSync(fix.artifact, 'utf8'));
    artifact.legalServiceImageDigest = 'legal-service:latest';
    writeFileSync(fix.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
  }, 'legalServiceImageDigest');

  expectFailure((fix) => {
    writeFileSync(fix.report, `${readFileSync(fix.report, 'utf8')}\nBearer example\n`);
  }, 'forbidden fragment');
});
