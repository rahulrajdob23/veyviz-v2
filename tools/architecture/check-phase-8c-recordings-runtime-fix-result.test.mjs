import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-8c-recordings-runtime-fix-result.mjs';
const artifactPath = 'artifacts/architecture/phase-8c-recordings-runtime-fix-result.json';
const reportPath = 'docs/architecture/phase-8c-recordings-runtime-fix-result.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-8c-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 8C result files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 8C evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 8C recordings runtime fix check passed/);
});

test('artifact records required recordings-only runtime fix scope', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '8C');
  assert.equal(artifact.namespace, 'veyviz-qa');
  assert.equal(artifact.deploymentMutated, 'recordings-service');
  assert.equal(artifact.liveMutationPerformed, true);
  assert.equal(artifact.liveMutationType, 'env-preserving-deployment-patch');
  assert.equal(artifact.rootCauseCategory, 'DB config');
});

test('checker rejects missing rollout, image, env, and service evidence', () => {
  for (const key of [
    'liveMutationPerformed',
    'imagePinnedByDigest',
    'envPreserved',
    'rolloutReady',
    'ingressAbsent',
    'secretValuesAvoided',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = false)), key);
  }
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.readyReplicas = 0)),
    'readyReplicas',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.serviceType = 'LoadBalancer')),
    'serviceType',
  );
});

test('checker rejects source, manifest, production, tenant, and external drift', () => {
  for (const key of [
    'sourceChanged',
    'imageBuiltAndPushed',
    'productionConfigChanged',
    'deploymentManifestChanged',
    'tenantSemanticsChanged',
    'externalContractsChanged',
    'secretValuesDecoded',
    'secretValuesPrinted',
    'otherDeploymentsMutated',
    'dbMutationPerformed',
    'secretsCreatedOrChanged',
    'iamChanged',
    'publicIngressCreated',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker enforces TCP health status contract', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.recordingsTcpHealth.liveStatus = 'warn')),
    'health.live',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.recordingsTcpHealth.readyStatus = 'warn')),
    'health.ready',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.recordingsTcpHealth.deepStatus = 'fail')),
    'health.deep',
  );
});

test('checker enforces final merged validation pass statuses', () => {
  for (const key of [
    'architectureGuardrails',
    'contractsCheck',
    'contractsTest',
    'contractsGuardrails',
    'secretHygieneCheck',
    'dockerBuildContextCheck',
  ]) {
    expectFailure(
      (fixture) =>
        mutateArtifact(fixture, (artifact) => {
          artifact.validation[key] = 'blocked: stale evidence';
        }),
      `validation.${key}`,
    );
  }
});

test('checker rejects stale guardrail and contract blockers', () => {
  for (const staleBlocker of [
    'pnpm run architecture:guardrails is blocked by stale generated files',
    'pnpm run contracts:check is blocked by a stale generated catalog',
    'pnpm run contracts:guardrails is blocked because it depends on blocked guardrails',
  ]) {
    expectFailure(
      (fixture) =>
        mutateArtifact(fixture, (artifact) => {
          artifact.blockers = [staleBlocker];
        }),
      'stale blocker',
    );
  }
});

test('checker rejects secret-looking fragments and protected-path markers', () => {
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\npassword=\n`),
    'password=',
  );
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/k8s/base');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'deployment.yaml'), 'phase-8c-recordings-runtime-fix\n');
  }, 'phase-8c-recordings-runtime-fix');
});
