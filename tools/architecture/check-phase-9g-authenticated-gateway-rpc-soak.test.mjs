import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-9g-authenticated-gateway-rpc-soak.mjs';
const artifactPath = 'artifacts/architecture/phase-9g-authenticated-gateway-rpc-soak.json';
const reportPath = 'docs/architecture/phase-9g-authenticated-gateway-rpc-soak.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function createFixture() {
  const dir = join(tmpdir(), `phase-9g-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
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

test('Phase 9G files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 9G authenticated soak evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 9G authenticated gateway RPC soak check passed/);
});

test('artifact records authenticated read-only execution and route failure honestly', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '9G');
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
  assert.equal(artifact.authenticatedPublicRoute.tenantReadOnlySessionEstablished, true);
  assert.deepEqual(artifact.authenticatedPublicRoute.statuses, [404]);
});

test('checker rejects guardrail drift', () => {
  for (const key of [
    'authenticatedGatewayRpcSoakExecuted',
    'timeoutPolicyObserved',
    'typedErrorEnvelopeObserved',
    'circuitBreakerPolicyObserved',
  ]) {
    expectFailure(
      (fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = false)),
      key,
    );
  }

  for (const key of [
    'tenantSemanticsChanged',
    'writeMethodsUsed',
    'storageStatesCommitted',
    'secretValuesPrinted',
    'productionReady',
  ]) {
    expectFailure(
      (fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)),
      key,
    );
  }
});

test('checker requires 60 rounds and blocks secret-looking evidence', () => {
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.rounds = 59)),
    'rounds',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.requestCount = 59)),
    'requestCount',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.authenticatedPublicRoute.response = 'Bearer secret'),
      ),
    'Bearer ',
  );
});
