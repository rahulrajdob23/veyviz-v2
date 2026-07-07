import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath =
  'tools/architecture/check-phase-8b-product-wide-feature-architecture-matrix.mjs';
const artifactPath =
  'artifacts/architecture/phase-8b-product-wide-feature-architecture-matrix.json';
const reportPath = 'docs/architecture/phase-8b-product-wide-feature-architecture-matrix.md';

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
  'external-ai-service-client-ingest',
];

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-8b-${process.pid}-${Date.now()}-${Math.random()}`);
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
    [checkerPath, '--artifact', fixture.artifact, '--report', fixture.report],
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

test('Phase 8B files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 8B product matrix', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 8B product-wide feature architecture matrix check passed/);
});

test('artifact records required phase, objective, no live mutation, and exact features', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '8B');
  assert.equal(
    artifact.objective,
    'product-wide-feature-architecture-and-production-readiness-matrix',
  );
  assert.equal(artifact.liveMutationPerformed, false);
  assert.deepEqual(
    artifact.features.map((entry) => entry.feature),
    requiredFeatures,
  );
  assert.equal(artifact.allRequiredFeaturesCovered, true);
  assert.equal(artifact.apiGatewayChokePointIncluded, true);
  assert.equal(artifact.alertsChokePointIncluded, true);
  assert.equal(artifact.recordingsRuntimeBlockerIncluded, true);
  assert.equal(
    artifact.recordingsRuntimeBlockerStatus,
    'phase-8a-blocker-resolved-by-phase-8c-qa-runtime-fix; product-readiness-remains-not-ready',
  );
  assert.equal(artifact.productionReady, false);
});

test('each feature carries the required matrix fields and readiness disposition', () => {
  const artifact = readArtifact();
  for (const entry of artifact.features) {
    assert.equal(typeof entry.feature, 'string');
    assert.equal(Array.isArray(entry.frontendSurfaces), true, entry.feature);
    assert.equal(Array.isArray(entry.apiGatewayRoutes), true, entry.feature);
    assert.equal(Array.isArray(entry.owningServices), true, entry.feature);
    assert.equal(Array.isArray(entry.internalCommands), true, entry.feature);
    assert.equal(typeof entry.dbOwnership, 'object', entry.feature);
    assert.equal(Object.hasOwn(entry.dbOwnership, 'owner'), true, entry.feature);
    assert.equal(Object.hasOwn(entry.dbOwnership, 'sharedMongoUsed'), true, entry.feature);
    assert.equal(Object.hasOwn(entry.dbOwnership, 'serviceDbOptIn'), true, entry.feature);
    assert.equal(Array.isArray(entry.redisDependencies), true, entry.feature);
    assert.equal(Array.isArray(entry.natsDependencies), true, entry.feature);
    assert.equal(Array.isArray(entry.externalContracts), true, entry.feature);
    assert.equal(typeof entry.tenantAuthorizationPath, 'string', entry.feature);
    assert.equal(typeof entry.healthReadinessStatus, 'string', entry.feature);
    assert.equal(typeof entry.qaRuntimeStatus, 'string', entry.feature);
    assert.equal(typeof entry.e2eCoverage, 'string', entry.feature);
    assert.equal(typeof entry.architectureRisk, 'string', entry.feature);
    assert.equal(typeof entry.productionReadiness, 'string', entry.feature);
    assert.equal(Array.isArray(entry.requiredRemediation), true, entry.feature);
  }
});

test('recordings includes Phase 8A blocker history, Phase 8C resolution, and product is not production ready', () => {
  const recordings = readArtifact().features.find((entry) => entry.feature === 'recordings');
  assert.equal(recordings.productionReadiness, 'not-ready');
  assert.match(recordings.qaRuntimeStatus, /Phase 8C restored recordings-service/);
  assert.equal(
    recordings.requiredRemediation.some((item) => /Phase 8C/.test(item)),
    true,
  );
});

test('checker rejects missing features, approval drift, report gaps, and secret-looking content', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.features = artifact.features.filter((entry) => entry.feature !== 'dashboard');
      }),
    'features must be exactly',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.productionReady = true)),
    'productionReady',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        delete artifact.features[0].tenantAuthorizationPath;
      }),
    'tenantAuthorizationPath',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replaceAll('External AI / Service-Client Ingest', 'External Integrations'),
      ),
    'External AI / Service-Client Ingest',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});
