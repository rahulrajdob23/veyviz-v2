import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-8k-tenant-negative-auth-regression-packet.mjs';
const artifactPath = 'artifacts/architecture/phase-8k-tenant-negative-auth-regression-packet.json';
const reportPath = 'docs/architecture/phase-8k-tenant-negative-auth-regression-packet.md';
const e2eSpecPath = 'apps/web/tests/e2e/product-readiness/tenant-negative-auth-regression.spec.ts';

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
  const dir = join(tmpdir(), `phase-8k-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  const specDir = join(dir, 'apps/web/tests/e2e/product-readiness');
  mkdirSync(specDir, { recursive: true });
  const spec = join(specDir, 'tenant-negative-auth-regression.spec.ts');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readReport());
  writeFileSync(spec, readFileSync(e2eSpecPath, 'utf8'));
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

test('Phase 8K files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath, e2eSpecPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 8K packet', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 8K tenant-negative auth regression packet check passed/);
});

test('artifact records blocked read-only execution packet', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '8K');
  assert.equal(artifact.objective, 'tenant-negative-and-auth-permission-regression-packet');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.productionMutationPerformed, false);
  assert.equal(artifact.dbMutationPerformed, false);
  assert.equal(artifact.fixtureSeedingPerformed, false);
  assert.equal(artifact.writeHttpMethodsUsed, false);
  assert.equal(artifact.executionStatus, 'blocked');
  assert.equal(artifact.executionBlocker, 'approved QA web/auth tenant pair unavailable');
  assert.equal(artifact.productionReady, false);
});

test('artifact covers all 14 features with tenant-negative cases planned', () => {
  const artifact = readArtifact();
  assert.deepEqual(artifact.requiredFeaturesCovered, requiredFeatures);
  assert.deepEqual(
    artifact.featureCoverage.map((entry) => entry.feature),
    requiredFeatures,
  );
  for (const entry of artifact.featureCoverage) {
    assert.equal(entry.tenantAPositiveReadPlanned, true);
    assert.equal(entry.tenantBNegativeReadPlanned, true);
    assert.equal(entry.permissionDeniedCasePlanned, true);
    assert.equal(entry.crossTenantLeakCheckPlanned, true);
    assert.equal(entry.mutationPerformed, false);
    assert.equal(entry.executionStatus, 'blocked');
    assert.equal(entry.blocker, 'approved QA web/auth tenant pair unavailable');
  }
});

test('checker rejects missing feature coverage and mutation drift', () => {
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.featureCoverage = [])),
    'featureCoverage',
  );
  for (const key of [
    'liveMutationPerformed',
    'productionMutationPerformed',
    'dbMutationPerformed',
    'fixtureSeedingPerformed',
    'writeHttpMethodsUsed',
    'secretValuesDecoded',
    'secretValuesPrinted',
    'rawLogsCommitted',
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
        artifact.featureCoverage[0].executionStatus = 'pass';
        artifact.featureCoverage[0].blocker = '';
      }),
    'featureCoverage.dashboard',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replace('required tenant principals', 'tenant principals'),
      ),
    'required tenant principals',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(fixture.spec, `${readFileSync(fixture.spec, 'utf8')}\nmethod: 'POST'\n`),
    'forbidden write method',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});

test('checker rejects protected path mutation markers', () => {
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'services/api-gateway/src');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'marker.ts'), 'phase-8k-tenant-auth-changed\n');
  }, 'phase-8k-tenant-auth-changed');
});
