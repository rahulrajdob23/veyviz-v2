import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-11d-lpr-runtime-package-integration.mjs';
const artifactPath = 'artifacts/architecture/phase-11d-lpr-runtime-package-integration.json';
const reportPath = 'docs/architecture/phase-11d-lpr-runtime-package-integration.md';
const packagePath = 'services/lpr/package.json';
const mainPath = 'services/lpr/src/main.ts';
const modulePath = 'services/lpr/src/lpr.module.ts';
const healthPath = 'services/lpr/src/health/lpr-health.controller.ts';
const runtimePath = 'services/lpr/src/runtime/lpr-runtime-package-readiness.ts';
const runtimeSpecPath = 'services/lpr/src/runtime/lpr-runtime-package-readiness.spec.ts';
const contractsPath = 'services/lpr/src/contracts/lpr-command-contracts.ts';

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-11d-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readReport());
  return { dir, artifact, report };
}

function runChecker(args = []) {
  return spawnSync(process.execPath, [checkerPath, ...args], { encoding: 'utf8' });
}

function mutateArtifact(fixture, mutator) {
  const artifact = JSON.parse(readFileSync(fixture.artifact, 'utf8'));
  mutator(artifact);
  writeFileSync(fixture.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
}

function expectFailure(mutator, expectedFragment) {
  const fixture = createFixture();
  try {
    mutator(fixture);
    const result = runChecker(['--artifact', fixture.artifact, '--report', fixture.report]);
    assert.notEqual(result.status, 0, 'checker should fail');
    assert.match(`${result.stdout}\n${result.stderr}`, new RegExp(escapeRegExp(expectedFragment)));
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
}

test('Phase 11D LPR runtime package integration files exist', () => {
  for (const filePath of [
    checkerPath,
    artifactPath,
    reportPath,
    packagePath,
    mainPath,
    modulePath,
    healthPath,
    runtimePath,
    runtimeSpecPath,
    contractsPath,
  ]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 11D LPR runtime package integration evidence', () => {
  const result = runChecker();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 11D LPR runtime package integration passed/);
});

test('artifact records required Phase 11D evidence without runtime traffic or production readiness', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '11D');
  assert.equal(artifact.lprWorkspaceIntegrated, true);
  assert.equal(artifact.lprBuildPasses, true);
  assert.equal(artifact.lprTestsPass, true);
  assert.equal(artifact.runtimeTrafficSwitched, false);
  assert.equal(artifact.legacyAnalyticsCompatibilityPreserved, true);
  assert.equal(artifact.dbMigrationPerformed, false);
  assert.equal(artifact.jetstreamDecision, 'deferred');
  assert.equal(artifact.cqrsDecision, 'deferred');
  assert.equal(artifact.productionReady, false);
});

test('source integrates a runtime package while preserving compatibility and no MessagePattern handlers', () => {
  const packageSource = readFileSync(packagePath, 'utf8');
  const healthSource = readFileSync(healthPath, 'utf8');
  const runtimeSource = readFileSync(runtimePath, 'utf8');
  const contractsSource = readFileSync(contractsPath, 'utf8');

  assert.match(packageSource, /"name": "@veyviz\/lpr"/);
  assert.match(packageSource, /"prebuild": "pnpm --filter @veyviz\/contracts run build"/);
  assert.match(packageSource, /"build": "nest build"/);
  assert.match(packageSource, /"pretest": "pnpm --filter @veyviz\/contracts run build"/);
  assert.match(packageSource, /"test": "jest"/);
  assert.match(healthSource, /runtimePackageReadinessCheck/);
  assert.match(runtimeSource, /lprWorkspaceIntegrated:\s*true/);
  assert.match(runtimeSource, /lprBuildPasses:\s*true/);
  assert.match(runtimeSource, /lprTestsPass:\s*true/);
  assert.doesNotMatch(healthSource, /@MessagePattern/);
  assert.doesNotMatch(runtimeSource, /@MessagePattern/);
  assert.match(contractsSource, /analytics\.lpr_recognitions\.ingest/);
});

test('checker rejects forbidden Phase 11D drift and secret-looking report content', () => {
  for (const key of [
    'runtimeTrafficSwitched',
    'dbMigrationPerformed',
    'productionReady',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }

  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.jetstreamDecision = 'enabled')),
    'jetstreamDecision',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.legacyAnalyticsCompatibilityPreserved = false),
      ),
    'legacyAnalyticsCompatibilityPreserved',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replaceAll('Runtime Package Integration', 'Integration'),
      ),
    'Runtime Package Integration',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});
