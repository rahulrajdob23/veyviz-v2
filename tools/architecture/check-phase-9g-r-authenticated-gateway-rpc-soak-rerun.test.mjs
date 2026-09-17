import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-9g-r-authenticated-gateway-rpc-soak-rerun.mjs';
const artifactPath = 'artifacts/architecture/phase-9g-r-authenticated-gateway-rpc-soak-rerun.json';
const reportPath = 'docs/architecture/phase-9g-r-authenticated-gateway-rpc-soak-rerun.md';
const specPath = 'apps/web/tests/e2e/product-readiness/gateway-alert-types-rpc-soak.spec.ts';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function fixture() {
  const dir = join(tmpdir(), `phase-9g-r-${process.pid}-${Date.now()}-${Math.random()}`);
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

function mutateArtifact(paths, mutator) {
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

test('Phase 9G-R files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath, specPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 9G-R evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 9G-R authenticated gateway RPC soak rerun check passed/);
});

test('artifact records authenticated rerun and honest failure', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '9G-R');
  assert.equal(artifact.authenticatedGatewayRpcSoakExecuted, true);
  assert.equal(artifact.gatewayPath, 'alert-types');
  assert.equal(artifact.authenticatedReadOnlyRouteStatus, 'fail');
  assert.equal(artifact.rounds, 60);
  assert.equal(artifact.requestCount, 60);
  assert.equal(artifact.http5xxCount, 0);
  assert.equal(artifact.timeoutCount, 0);
  assert.equal(artifact.gatewayHealthLive, 'pass');
  assert.equal(artifact.gatewayHealthReady, 'pass');
  assert.match(artifact.gatewayHealthDeep, /^(pass|warn)$/);
  assert.equal(artifact.timeoutPolicyObserved, true);
  assert.equal(artifact.typedErrorEnvelopeObserved, true);
  assert.equal(artifact.circuitBreakerPolicyObserved, true);
  assert.equal(artifact.tenantSemanticsChanged, false);
  assert.equal(artifact.writeMethodsUsed, false);
  assert.equal(artifact.storageStatesCommitted, false);
  assert.equal(artifact.secretValuesPrinted, false);
  assert.equal(artifact.productionReady, false);
  assert.deepEqual(artifact.authenticatedPublicRoute.statuses, [401]);
});

test('checker rejects safety drift and false production readiness', () => {
  for (const key of [
    'authenticatedGatewayRpcSoakExecuted',
    'timeoutPolicyObserved',
    'typedErrorEnvelopeObserved',
    'circuitBreakerPolicyObserved',
  ]) {
    expectFailure((paths) => mutateArtifact(paths, (artifact) => (artifact[key] = false)), key);
  }

  for (const key of [
    'tenantSemanticsChanged',
    'writeMethodsUsed',
    'storageStatesCommitted',
    'secretValuesPrinted',
    'productionReady',
  ]) {
    expectFailure((paths) => mutateArtifact(paths, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker requires 60 rounds and rejects token-like evidence/spec write helpers', () => {
  expectFailure((paths) => mutateArtifact(paths, (artifact) => (artifact.rounds = 59)), 'rounds');
  expectFailure(
    (paths) => mutateArtifact(paths, (artifact) => (artifact.requestCount = 59)),
    'requestCount',
  );
  expectFailure(
    (paths) =>
      mutateArtifact(paths, (artifact) => {
        artifact.authenticatedPublicRoute.response = 'Bearer secret';
      }),
    'Bearer ',
  );
  // THE REALISTIC WRITE, not the obvious one. The spec drives everything through
  // requestJson -> page.evaluate -> fetch and never touches Playwright's APIRequestContext, so
  // the old `request.post(` rule could not fire. Appending a POST beside the asserted GET left
  // the checker at 5/5 pass, exit 0.
  expectFailure((paths) => {
    writeFileSync(
      paths.spec,
      `${readFileSync(paths.spec, 'utf8')}\nawait requestJson(page, '/web-api/alert-types', 'POST');\n`,
    );
  }, 'non-read request');
  // Any other route, any other verb - not just the alert-types path the soak names.
  expectFailure((paths) => {
    writeFileSync(
      paths.spec,
      `${readFileSync(paths.spec, 'utf8')}\nawait requestJson(page, '/web-api/cameras', 'DELETE');\n`,
    );
  }, 'non-read request');
  // The read-only reading of every two-argument call depends on the helper defaulting to GET.
  expectFailure((paths) => {
    writeFileSync(
      paths.spec,
      readFileSync(paths.spec, 'utf8').replace(
        "method: 'GET' | 'POST' = 'GET',",
        "method: 'GET' | 'POST' = 'POST',",
      ),
    );
  }, "method: 'GET' | 'POST' = 'GET',");
});
