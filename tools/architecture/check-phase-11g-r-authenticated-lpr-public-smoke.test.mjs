import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-11g-r-authenticated-lpr-public-smoke.mjs';
const artifactPath = 'artifacts/architecture/phase-11g-r-authenticated-lpr-public-smoke.json';
const reportPath = 'docs/architecture/phase-11g-r-authenticated-lpr-public-smoke.md';
const specPath = 'apps/web/tests/e2e/product-readiness/lpr-public-smoke.spec.ts';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function fixture() {
  const dir = join(tmpdir(), `phase-11g-r-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  const spec = join(dir, 'spec.ts');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
  writeFileSync(spec, readFileSync(specPath, 'utf8'));
  return { dir, artifact, report, spec };
}

function runChecker(paths) {
  return spawnSync(
    process.execPath,
    [checkerPath, '--artifact', paths.artifact, '--report', paths.report, '--spec', paths.spec],
    { encoding: 'utf8' },
  );
}

function mutate(paths, mutator) {
  const artifact = JSON.parse(readFileSync(paths.artifact, 'utf8'));
  mutator(artifact);
  writeFileSync(paths.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
}

function expectFailure(mutator, expectedFragment) {
  const paths = fixture();
  try {
    mutator(paths);
    const result = runChecker(paths);
    assert.notEqual(result.status, 0, 'checker should fail');
    assert.match(`${result.stdout}\n${result.stderr}`, new RegExp(expectedFragment));
  } finally {
    rmSync(paths.dir, { recursive: true, force: true });
  }
}

test('Phase 11G-R files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath, specPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 11G-R evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 11G-R authenticated LPR public smoke check passed/);
});

test('artifact records authenticated smoke and honest route failure', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '11G-R');
  assert.equal(artifact.authenticatedLprPublicSmokeExecuted, true);
  assert.equal(artifact.lprTrafficSwitched, false);
  assert.equal(artifact.lprServiceTargetUsed, false);
  assert.equal(artifact.lprPrivateDbUsed, false);
  assert.equal(artifact.legacyAnalyticsCompatibilityPreserved, true);
  assert.equal(artifact.writeMethodsUsed, false);
  assert.equal(artifact.tenantAuthPreserved, true);
  assert.equal(artifact.routeSmokeStatus, 'fail');
  assert.equal(artifact.liveMetadataCorrectionPerformed, true);
  assert.equal(artifact.apiGatewayRouteGroupsAfter, 'core,alerts,reports,analytics');
  assert.equal(artifact.productionReady, false);
  assert.equal(artifact.routesFailed.length, 5);
});

test('checker rejects unsafe or false success drift', () => {
  for (const key of [
    'authenticatedLprPublicSmokeExecuted',
    'legacyAnalyticsCompatibilityPreserved',
    'tenantAuthPreserved',
  ]) {
    expectFailure((paths) => mutate(paths, (artifact) => (artifact[key] = false)), key);
  }

  for (const key of [
    'lprTrafficSwitched',
    'lprServiceTargetUsed',
    'lprPrivateDbUsed',
    'writeMethodsUsed',
    'secretValuesPrinted',
    'storageStatesCommitted',
    'productionReady',
  ]) {
    expectFailure((paths) => mutate(paths, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker requires all route failures and rejects token-like evidence/spec writes', () => {
  expectFailure(
    (paths) =>
      mutate(paths, (artifact) => {
        artifact.routesFailed = artifact.routesFailed.slice(1);
      }),
    'routesFailed',
  );
  expectFailure(
    (paths) =>
      mutate(paths, (artifact) => {
        artifact.leak = 'Bearer secret';
      }),
    'Bearer ',
  );
  expectFailure((paths) => {
    writeFileSync(paths.spec, `${readFileSync(paths.spec, 'utf8')}\nawait request.post('/x');\n`);
  }, 'request.post');
});
