import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-8l-load-soak-baseline-execution-packet.mjs';
const artifactPath = 'artifacts/architecture/phase-8l-load-soak-baseline-execution-packet.json';
const reportPath = 'docs/architecture/phase-8l-load-soak-baseline-execution-packet.md';
const specPath = 'apps/web/tests/e2e/product-readiness/load-soak-baseline.spec.ts';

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
  const dir = join(tmpdir(), `phase-8l-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  const specDir = join(dir, 'apps/web/tests/e2e/product-readiness');
  mkdirSync(specDir, { recursive: true });
  const spec = join(specDir, 'load-soak-baseline.spec.ts');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readReport());
  writeFileSync(spec, readFileSync(specPath, 'utf8'));
  return { dir, artifact, report, spec };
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
      '--spec',
      fixture.spec,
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

test('Phase 8L files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath, specPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 8L packet', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 8L load and soak baseline packet check passed/);
});

test('artifact records blocked read-only load/soak packet', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '8L');
  assert.equal(artifact.objective, 'load-and-soak-baseline-execution-packet');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.productionMutationPerformed, false);
  assert.equal(artifact.dbMutationPerformed, false);
  assert.equal(artifact.fixtureSeedingPerformed, false);
  assert.equal(artifact.writeHttpMethodsUsed, false);
  assert.equal(artifact.executionStatus, 'blocked');
  assert.equal(artifact.executionBlocker, 'approved QA web/auth/load target unavailable');
  assert.equal(artifact.loadBaselineExecuted, false);
  assert.equal(artifact.soakBaselineExecuted, false);
  assert.equal(artifact.soakLoopUsesFullBoundedDuration, true);
  assert.equal(artifact.defaultDurationBreakRemoved, true);
  assert.equal(artifact.productionReady, false);
});

test('artifact covers all 14 features, metrics, and thresholds', () => {
  const artifact = readArtifact();
  assert.deepEqual(artifact.targetFeatureCoverage, requiredFeatures);
  assert.deepEqual(
    artifact.featureLoadCases.map((entry) => entry.feature),
    requiredFeatures,
  );
  for (const entry of artifact.featureLoadCases) {
    assert.equal(entry.readOnlyRoutePlanned, true);
    assert.equal(entry.readOnlyApiPlanned, true);
    assert.equal(entry.writePathUsed, false);
    assert.equal(entry.executionStatus, 'blocked');
    assert.equal(entry.blocker, 'approved QA web/auth/load target unavailable');
  }
  assert.deepEqual(artifact.metricsPlanned, [
    'request_count',
    'success_count',
    'failure_count',
    'p50_latency_ms',
    'p95_latency_ms',
    'max_latency_ms',
    'http_5xx_count',
    'http_4xx_count',
    'timeout_count',
  ]);
  assert.equal(artifact.acceptanceThresholdsPlanned.p95LatencyMaxMs, 2000);
});

test('checker rejects missing feature coverage and mutation drift', () => {
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.featureLoadCases = [])),
    'featureLoadCases',
  );
  for (const key of [
    'liveMutationPerformed',
    'productionMutationPerformed',
    'dbMutationPerformed',
    'fixtureSeedingPerformed',
    'writeHttpMethodsUsed',
    'rawResponseBodiesCommitted',
    'rawLogsCommitted',
    'secretValuesDecoded',
    'secretValuesPrinted',
    'tenantPayloadsPersisted',
    'tenantSemanticsChanged',
    'tenantAuthorizationChanged',
    'externalContractsChanged',
    'productionReady',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects fake execution, report gaps, spec write methods, and secrets', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.executionStatus = 'blocked';
        artifact.executionBlocker = '';
      }),
    'executionBlocker',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.featureLoadCases[0].writePathUsed = true;
      }),
    'featureLoadCases.dashboard',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replace('planned concurrency/duration', 'planned duration'),
      ),
    'planned concurrency/duration',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(fixture.spec, `${readFileSync(fixture.spec, 'utf8')}\nrequest.post('/x')\n`),
    'forbidden write method',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.spec,
        `${readFileSync(fixture.spec, 'utf8')}\nif (durationSeconds === 300) break\n`,
      ),
    'if \\(durationSeconds === 300\\) break',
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
    writeFileSync(join(protectedDir, 'marker.yaml'), 'phase-8l-kubernetes-mutated\n');
  }, 'phase-8l-kubernetes-mutated');
});
