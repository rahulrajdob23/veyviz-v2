import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-9f-gateway-rpc-runtime-soak.mjs';
const artifactPath = 'artifacts/architecture/phase-9f-gateway-rpc-runtime-soak.json';
const reportPath = 'docs/architecture/phase-9f-gateway-rpc-runtime-soak.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function createFixture() {
  const dir = join(tmpdir(), `phase-9f-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 9F files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 9F runtime soak evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 9F gateway RPC runtime soak check passed/);
});

test('artifact records read-only gateway RPC runtime soak evidence', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '9F');
  assert.equal(artifact.objective, 'gateway-rpc-runtime-soak');
  assert.equal(artifact.gatewayRpcRuntimeSoakExecuted, true);
  assert.equal(artifact.gatewayHealthLive, 'pass');
  assert.equal(artifact.gatewayHealthReady, 'pass');
  assert.match(artifact.gatewayHealthDeep, /^(pass|warn)$/);
  assert.equal(artifact.alertTypesRouteAuthenticated, false);
  assert.match(artifact.alertTypesRouteAuthBlocker, /auth/i);
  assert.equal(artifact.timeoutPolicyObserved, true);
  assert.equal(artifact.publicUrlChanged, false);
  assert.equal(artifact.tenantSemanticsChanged, false);
  assert.equal(artifact.productionReady, false);
  assert.equal(artifact.scope.readOnly, true);
  assert.equal(artifact.scope.sourceMutation, false);
  assert.equal(artifact.scope.deploymentMutation, false);
  assert.equal(artifact.health.live.samples.length, 10);
  assert.equal(artifact.health.ready.samples.length, 10);
  assert.equal(artifact.health.deep.samples.length, 10);
  assert.equal(artifact.alertTypesRoute.samples.length, 10);
  assert.equal(artifact.alertTypesRoute.statusCode, 401);
  assert.equal(artifact.alertTypesRoute.presentBehindAuth, true);
});

test('checker rejects required evidence drift', () => {
  for (const key of ['gatewayRpcRuntimeSoakExecuted', 'timeoutPolicyObserved']) {
    expectFailure(
      (fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = false)),
      key,
    );
  }
  for (const key of ['publicUrlChanged', 'tenantSemanticsChanged', 'productionReady']) {
    expectFailure(
      (fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)),
      key,
    );
  }
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.scope.deploymentMutation = true)),
    'deploymentMutation',
  );
});

test('checker requires auth blocker and rejects secret-looking evidence', () => {
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.alertTypesRouteAuthBlocker = '')),
    'alertTypesRouteAuthBlocker',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.alertTypesRoute.response = 'Bearer secret'),
      ),
    'Bearer ',
  );
});
