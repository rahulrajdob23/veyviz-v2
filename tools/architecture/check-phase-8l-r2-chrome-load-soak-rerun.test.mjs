import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-8l-r2-chrome-load-soak-rerun.mjs';
const artifactPath = 'artifacts/architecture/phase-8l-r2-chrome-load-soak-rerun.json';
const reportPath = 'docs/architecture/phase-8l-r2-chrome-load-soak-rerun.md';
const specPath = 'apps/web/tests/e2e/product-readiness/load-soak-baseline.spec.ts';

function createFixture() {
  const dir = join(tmpdir(), `phase-8l-r2-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  const spec = join(dir, 'load-soak-baseline.spec.ts');
  writeFileSync(artifact, readFileSync(artifactPath, 'utf8'));
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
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

test('Phase 8L-R2 files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath, specPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 8L-R2 evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 8L-R2 Chrome load\/soak rerun check passed/);
});

test('artifact records passing bounded load/soak rerun', () => {
  const artifact = JSON.parse(readFileSync(artifactPath, 'utf8'));
  assert.equal(artifact.phase, '8L-R2');
  assert.equal(artifact.domain, 'hub.veyviz.com');
  assert.equal(artifact.loadSoakRerunExecuted, true);
  assert.equal(artifact.durationSeconds, 300);
  assert.equal(artifact.maxConcurrency, 5);
  assert.equal(artifact.browserContextReuseImplemented, true);
  assert.equal(artifact.chromePluginOrExecutableUsed, true);
  assert.equal(artifact.writeHttpMethodsUsed, false);
  assert.equal(artifact.fixtureSeedingPerformed, false);
  assert.equal(artifact.storageStatesCommitted, false);
  assert.equal(artifact.secretValuesPrinted, false);
  assert.equal(artifact.transientAuthHelperCookieOutputOccurred, true);
  assert.equal(artifact.transientAuthHelperOutputCommitted, false);
  assert.equal(artifact.tenantAAuthSessionsInvalidatedAfterRun, true);
  assert.equal(artifact.loadSoakResult, 'pass');
  assert.equal(artifact.failureClass, 'none');
  assert.equal(artifact.requestCount, 1988);
  assert.equal(artifact.http5xxRatePercent, 0);
  assert.equal(artifact.writeMethodCount, 0);
  assert.equal(artifact.timeoutRatePercent, 0);
  assert.equal(artifact.browserCrash, false);
  assert.equal(artifact.browserCrashCount, 0);
  assert.equal(artifact.p95LatencyMs, 1078);
  assert.equal(artifact.productionReady, false);
});

test('checker rejects threshold and safety drift', () => {
  for (const field of [
    'writeHttpMethodsUsed',
    'fixtureSeedingPerformed',
    'storageStatesCommitted',
    'secretValuesPrinted',
    'browserCrash',
    'productionReady',
  ]) {
    expectFailure(
      (fixture) => mutateArtifact(fixture, (artifact) => (artifact[field] = true)),
      field,
    );
  }
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.durationSeconds = 299)),
    'durationSeconds',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.http5xxRatePercent = 1.01)),
    'http5xxRatePercent',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.timeoutRatePercent = 1.01)),
    'timeoutRatePercent',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.http5xxCount = 1;
        artifact.http5xxRatePercent = 0;
      }),
    'http5xxRatePercent',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.writeMethodCount = 1)),
    'writeMethodCount',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.p95LatencyMs = 2001)),
    'p95LatencyMs',
  );
});

test('checker rejects missing harness requirements and write methods', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.spec,
        readFileSync(fixture.spec, 'utf8').replaceAll('launchLoadContext', 'launchOldContext'),
      ),
    'launchLoadContext',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(fixture.spec, `${readFileSync(fixture.spec, 'utf8')}\nrequest.post('/x')\n`),
    'forbidden fragment',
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
    (fixture) =>
      writeFileSync(
        fixture.spec,
        `${readFileSync(fixture.spec, 'utf8')}\nawait browser.newContext({ storageState: storageStatePath })\n`,
      ),
    'browser.newContext',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.spec,
        readFileSync(fixture.spec, 'utf8').replace(
          "loadContext.context.on('request'",
          'context.off',
        ),
      ),
    'request',
  );
});

test('checker rejects report gaps and secret-looking fragments', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readFileSync(fixture.report, 'utf8').replace('acceptance thresholds', 'thresholds'),
      ),
    'acceptance thresholds',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(fixture.report, `${readFileSync(fixture.report, 'utf8')}\nBearer x\n`),
    'secret-looking',
  );
});
