import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-8h-product-ui-e2e-coverage-matrix.mjs';
const artifactPath = 'artifacts/architecture/phase-8h-product-ui-e2e-coverage-matrix.json';
const reportPath = 'docs/architecture/phase-8h-product-ui-e2e-coverage-matrix.md';

const requiredFeatures = [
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
];

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-8h-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readReport());
  return { dir, artifact, report };
}

function runChecker(fixture) {
  return spawnSync(process.execPath, [
    checkerPath,
    '--artifact',
    fixture.artifact,
    '--report',
    fixture.report,
  ], { encoding: 'utf8' });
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

test('Phase 8H files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 8H coverage matrix', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 8H product UI and E2E coverage matrix check passed/);
});

test('artifact covers every required product UI feature exactly once', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '8H');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.allMajorTabsCovered, true);
  assert.equal(artifact.productionReady, false);
  assert.deepEqual(
    artifact.uiFeatureCoverage.map((item) => item.feature),
    requiredFeatures,
  );
});

test('coverage entries carry route, component, backend, data, auth, status, blocker, and owner fields', () => {
  const artifact = readArtifact();
  for (const entry of artifact.uiFeatureCoverage) {
    assert.equal(typeof entry.feature, 'string');
    assert.ok(Array.isArray(entry.frontendRoutes), `${entry.feature} frontendRoutes`);
    assert.ok(Array.isArray(entry.components), `${entry.feature} components`);
    assert.ok(Array.isArray(entry.backendApis), `${entry.feature} backendApis`);
    assert.ok(Array.isArray(entry.requiredData), `${entry.feature} requiredData`);
    assert.equal(typeof entry.tenantAuthRequirement, 'string');
    assert.match(entry.currentE2eStatus, /^(none|partial|present)$/);
    assert.equal(typeof entry.blockedReason, 'string');
    assert.equal(typeof entry.ownerRemediationPhase, 'string');
  }
});

test('checker rejects live mutation, production-ready drift, missing features, bad statuses, and empty evidence', () => {
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.liveMutationPerformed = true)),
    'liveMutationPerformed',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.productionReady = true)),
    'productionReady',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => artifact.uiFeatureCoverage.pop()),
    'required feature',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.uiFeatureCoverage[0].currentE2eStatus = 'complete';
      }),
    'currentE2eStatus',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.uiFeatureCoverage[0].frontendRoutes = [];
      }),
    'frontendRoutes',
  );
});

test('checker rejects report gaps and secret-looking fragments', () => {
  expectFailure(
    (fixture) => writeFileSync(fixture.report, readReport().replace('Tenant And Auth Requirements', '')),
    'Tenant And Auth Requirements',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});
