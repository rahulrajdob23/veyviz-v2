import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath =
  'tools/architecture/check-phase-9e-api-gateway-rpc-runtime-rollout.mjs';
const artifactPath =
  'artifacts/architecture/phase-9e-api-gateway-rpc-runtime-rollout.json';
const reportPath = 'docs/architecture/phase-9e-api-gateway-rpc-runtime-rollout.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function createFixture() {
  const dir = join(tmpdir(), `phase-9e-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 9E files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 9E rollout evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /Phase 9E API Gateway RPC runtime rollout check passed/,
  );
});

test('artifact records QA-only immutable digest rollout evidence', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '9E');
  assert.equal(artifact.objective, 'api-gateway-rpc-runtime-rollout');
  assert.equal(artifact.environment.projectId, 'veyviz-qa');
  assert.equal(artifact.environment.namespace, 'veyviz-qa');
  assert.equal(artifact.liveMutationApproved, true);
  assert.equal(artifact.liveMutationScope, 'veyviz-qa only');
  assert.equal(artifact.apiGatewayImageBuiltAndPushed, true);
  assert.equal(artifact.apiGatewayDeploymentPatched, true);
  assert.equal(artifact.apiGatewayRolloutReady, true);
  assert.equal(artifact.internalRpcAdoptionLive, true);
  assert.equal(artifact.gatewayHealthLive, 'pass');
  assert.equal(artifact.gatewayHealthReady, 'pass');
  assert.match(artifact.gatewayHealthDeep, /^(pass|warn)$/);
  assert.equal(artifact.publicUrlChanged, false);
  assert.equal(artifact.tenantSemanticsChanged, false);
  assert.equal(artifact.productionReady, false);
  assert.match(artifact.image.digest, /^sha256:[a-f0-9]{64}$/);
  assert.equal(artifact.rollout.deployment, 'api-gateway');
  assert.equal(artifact.rollout.patchedByDigest, true);
  assert.equal(artifact.rollout.preservedEnv, true);
  assert.equal(artifact.health.live.passed, true);
  assert.equal(artifact.health.ready.passed, true);
  assert.equal(artifact.health.deep.passed, true);
  assert.match(artifact.health.deep.bodyStatus, /^(pass|warn)$/);
});

test('checker rejects required evidence drift', () => {
  for (const key of ['apiGatewayBuild', 'internalRpcBuild', 'contractsCheck', 'contractsTest', 'secretHygiene']) {
    expectFailure(
      (fixture) => mutateArtifact(fixture, (artifact) => (artifact.validations[key].passed = false)),
      key,
    );
  }
  for (const key of ['publicUrlChanged', 'tenantSemanticsChanged']) {
    expectFailure(
      (fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)),
      key,
    );
  }
});

test('checker requires rollback commands and rejects secret-looking evidence', () => {
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.rollback.commands = [])),
    'rollback.commands',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.rollout.command =
            'kubectl set image deployment/api-gateway api-gateway=Bearer secret'),
      ),
    'Bearer ',
  );
});
