import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-4a-qa-health-image-rollout-result.mjs';
const artifactPath = 'artifacts/architecture/phase-4a-qa-health-image-rollout-result.json';
const reportPath = 'docs/architecture/phase-4a-qa-health-image-rollout-result.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-4a-e-a-${process.pid}-${Date.now()}-${Math.random()}`);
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

function mutateArtifact(fixture, mutator) {
  const artifact = JSON.parse(readFileSync(fixture.artifact, 'utf8'));
  mutator(artifact);
  writeFileSync(fixture.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
}

test('Phase 4A-E-A evidence files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 4A-E-A QA health image rollout evidence passed/);
});

test('artifact records required QA target and successful live health', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '4A-E-A');
  assert.equal(artifact.projectId, 'veyviz-qa');
  assert.equal(artifact.cluster, 'veyviz-qa-gke-asia-south1');
  assert.equal(artifact.namespace, 'veyviz-qa');
  assert.deepEqual(artifact.servicesRolledOut, ['api-gateway', 'reports']);
  assert.deepEqual(artifact.imagesBuiltAndPushed, ['api-gateway', 'reports']);
  assert.equal(artifact.imagesPinnedByDigest, true);
  assert.equal(artifact.latestTagUsed, false);
  assert.equal(artifact.apiGatewayHealth.deepStatus, 200);
  assert.equal(artifact.reportsTcpHealth.deepStatus, 'pass');
  assert.equal(
    artifact.reportsDatabaseConfigReasonCodeAfterRemediation,
    'reports-db-opt-in-config-present',
  );
});

test('checker rejects phase, target, scope, service, image, rollout, and health drift', () => {
  expectFailure((fixture) => mutateArtifact(fixture, (a) => (a.phase = '4A-D')), 'phase');
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.projectId = 'veyviz-prod')),
    'projectId',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.cluster = 'wrong-cluster')),
    'cluster',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.namespace = 'default')),
    'namespace',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.mutationScope = 'all-services')),
    'mutationScope',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => a.servicesRolledOut.push('topology')),
    'servicesRolledOut',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => a.imagesBuiltAndPushed.push('alerts')),
    'imagesBuiltAndPushed',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.imagesPinnedByDigest = false)),
    'imagesPinnedByDigest',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.latestTagUsed = true)),
    'latestTagUsed',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.reportsRolloutReady = false)),
    'reportsRolloutReady',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.apiGatewayHealth.readyStatus = 503)),
    'apiGatewayHealth.readyStatus',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.reportsTcpHealth.readyStatus = 'fail')),
    'reportsTcpHealth.readyStatus',
  );
});

test('checker rejects probe, exposure, production, source, tenant, external, NATS, and remediation drift', () => {
  for (const [key, value] of [
    ['kubernetesProbeChanged', true],
    ['ingressCreated', true],
    ['loadBalancerServiceCreated', true],
    ['nodePortServiceCreated', true],
    ['productionConfigChanged', true],
    ['serviceSourceChanged', true],
    ['tenantSemanticsChanged', true],
    ['externalContractsChanged', true],
    ['natsOrServiceMeshAdded', true],
    ['topologyAlertsRecordingsNotRolledOutInThisPhase', false],
    ['reportsDeploymentEnvAliasRemediationApplied', false],
    ['reportsSourceChangedForRemediation', true],
    ['apiGatewayPatchedForRemediation', true],
    ['rollbackPerformedBeforeRemediation', true],
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (a) => (a[key] = value)), key);
  }
});

test('checker rejects missing digest, secret-looking fragments, and production path markers', () => {
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.imageReferences.reports.digest = 'missing')),
    'sha256',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/k8s/base');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'deployment.yaml'), 'REPORTS_DATABASE_CONFIG_OPT_IN=true\n');
  }, 'REPORTS_DATABASE_CONFIG_OPT_IN');
});
