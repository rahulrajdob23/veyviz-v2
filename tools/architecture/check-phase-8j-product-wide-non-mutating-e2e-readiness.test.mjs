import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-8j-product-wide-non-mutating-e2e-readiness.mjs';
const artifactPath = 'artifacts/architecture/phase-8j-product-wide-non-mutating-e2e-readiness.json';
const reportPath = 'docs/architecture/phase-8j-product-wide-non-mutating-e2e-readiness.md';
const e2eSpecPath = 'apps/web/tests/e2e/product-readiness/product-wide-readiness.spec.ts';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-8j-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readReport());
  return { dir, artifact, report };
}

function runChecker(fixture) {
  return spawnSync(
    process.execPath,
    [
      checkerPath,
      '--artifact',
      fixture.artifact,
      '--report',
      fixture.report,
      '--protected-root',
      fixture.dir,
    ],
    { encoding: 'utf8' },
  );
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
    const result = runChecker(fixture);
    assert.notEqual(result.status, 0, 'checker should fail');
    assert.match(`${result.stdout}\n${result.stderr}`, new RegExp(expectedFragment));
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
}

test('Phase 8J files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath, e2eSpecPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 8J readiness packet', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 8J product-wide non-mutating E2E readiness check passed/);
});

test('artifact records read-only boundaries and auth blocker', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '8J');
  assert.equal(artifact.objective, 'product-wide-non-mutating-e2e-readiness-suite');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.mutationPerformed, false);
  assert.equal(artifact.productionReady, false);
  assert.equal(artifact.e2eExecutionStatus, 'blocked');
  assert.equal(artifact.e2eBlocker, 'QA web/auth route unavailable for non-mutating E2E');
});

test('artifact covers all 14 product features with non-mutating status fields', () => {
  const artifact = readArtifact();
  assert.deepEqual(
    artifact.featureResults.map((entry) => entry.feature),
    [
      'dashboard',
      'alerts',
      'recordings',
      'analytics',
      'lpr',
      'drawing-calibration',
      'access-control',
      'site-topology',
      'settings',
      'watchlist',
      'forensics',
      'reports',
      'live-video',
      'external-ai-service-client-ingest',
    ],
  );
  for (const entry of artifact.featureResults) {
    assert.equal(entry.testStatus, 'blocked', `${entry.feature} should be blocked by auth`);
    assert.equal(entry.frontendRouteChecked, false);
    assert.equal(entry.backendReadApisChecked, false);
    assert.equal(entry.tenantAuthChecked, false);
    assert.equal(entry.mutationPerformed, false);
    assert.equal(entry.blocker, 'QA web/auth route unavailable for non-mutating E2E');
    assert.ok(Array.isArray(entry.requiredRemediation));
  }
});

test('checker rejects missing feature coverage and mutation drift', () => {
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.featureResults = [])),
    'featureResults',
  );
  for (const key of [
    'liveMutationPerformed',
    'mutationPerformed',
    'kubernetesMutationPerformed',
    'dockerBuildOrPushPerformed',
    'serviceSourceChanged',
    'deploymentManifestChanged',
    'productionConfigChanged',
    'dbMutationPerformed',
    'secretOrIamMutationPerformed',
    'publicIngressCreated',
    'fixtureSeedingPerformed',
    'writeHttpMethodsUsed',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects fake success, missing blockers, report gaps, and secret fragments', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.e2eExecutionStatus = 'pass';
        artifact.e2eBlocker = '';
      }),
    'e2eExecutionStatus',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.featureResults[0].testStatus = 'pass';
        artifact.featureResults[0].blocker = '';
      }),
    'featureResults.dashboard',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(fixture.report, readReport().replace('No writes. No seeding.', 'No writes.')),
    'No writes. No seeding.',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});

test('checker rejects protected path mutation markers', () => {
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/k8s/base');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'deployment.yaml'), 'phase-8j-public-ingress-created\n');
  }, 'phase-8j-public-ingress-created');
});
