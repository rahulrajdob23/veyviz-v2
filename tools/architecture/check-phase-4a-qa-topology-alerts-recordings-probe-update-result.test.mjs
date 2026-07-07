import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath =
  'tools/architecture/check-phase-4a-qa-topology-alerts-recordings-probe-update-result.mjs';
const artifactPath =
  'artifacts/architecture/phase-4a-qa-topology-alerts-recordings-probe-update-result.json';
const reportPath =
  'docs/architecture/phase-4a-qa-topology-alerts-recordings-probe-update-result.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-4a-e-d-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 4A-E-D evidence files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /Phase 4A-E-D QA topology alerts recordings probe update evidence passed/,
  );
});

test('artifact records required QA target, services, probes, and health', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '4A-E-D');
  assert.equal(artifact.projectId, 'veyviz-qa');
  assert.equal(artifact.cluster, 'veyviz-qa-gke-asia-south1');
  assert.equal(artifact.namespace, 'veyviz-qa');
  assert.deepEqual(artifact.servicesPatched, ['topology', 'alerts', 'recordings']);
  assert.deepEqual(artifact.deploymentsPatched, [
    'topology-service',
    'alerts-service',
    'recordings-service',
  ]);
  assert.deepEqual(artifact.patchOrder, [
    'topology-service',
    'alerts-service',
    'recordings-service',
  ]);
  assert.equal(artifact.probeKind, 'exec');
  assert.equal(artifact.probeUsesObservableSubscribe, true);
  assert.equal(artifact.probeUsesRootRxjs, false);
  assert.equal(artifact.topologyTcpHealth.readyStatus, 'pass');
  assert.equal(artifact.alertsTcpHealth.readyStatus, 'pass');
  assert.equal(artifact.recordingsTcpHealth.readyStatus, 'pass');
});

test('checker rejects phase, target, scope, service, deployment, and order drift', () => {
  expectFailure((fixture) => mutateArtifact(fixture, (a) => (a.phase = '4A-E-C')), 'phase');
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
    (fixture) => mutateArtifact(fixture, (a) => a.servicesPatched.push('api-gateway')),
    'servicesPatched',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => a.deploymentsPatched.push('reports-service')),
    'deploymentsPatched',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (a) => (a.patchOrder = ['alerts-service', 'topology-service'])),
    'patchOrder',
  );
});

test('checker rejects probe, rollout, health, exposure, source, tenant, and external drift', () => {
  for (const [key, value] of [
    ['topologyProbeChanged', false],
    ['alertsProbeChanged', false],
    ['recordingsProbeChanged', false],
    ['probeKind', 'http'],
    ['probeUsesRootRxjs', true],
    ['probeUsesObservableSubscribe', false],
    ['probeRequiresNestMicroservicesOnly', false],
    ['probePreflightPassed', false],
    ['topologyRolloutReady', false],
    ['alertsRolloutReady', false],
    ['recordingsRolloutReady', false],
    ['imagesChanged', true],
    ['serviceSourceChanged', true],
    ['deploymentManifestChanged', true],
    ['ingressCreated', true],
    ['loadBalancerServiceCreated', true],
    ['nodePortServiceCreated', true],
    ['serviceExposureChanged', true],
    ['productionConfigChanged', true],
    ['tenantSemanticsChanged', true],
    ['externalContractsChanged', true],
    ['natsOrServiceMeshAdded', true],
    ['apiGatewayTouched', true],
    ['reportsTouched', true],
    ['topologyHealthRedisTouched', true],
    ['secretValuesPrinted', true],
    ['tenantDataQueried', true],
    ['rollbackPerformed', true],
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (a) => (a[key] = value)), key);
  }
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.topologyTcpHealth.liveStatus = 'fail')),
    'topologyTcpHealth.liveStatus',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.alertsTcpHealth.readyStatus = 'warn')),
    'alertsTcpHealth.readyStatus',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.recordingsTcpHealth.deepStatus = 'fail')),
    'recordingsTcpHealth.deepStatus',
  );
});

test('checker rejects secret-looking fragments and protected production markers', () => {
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nredis://example\n`),
    'redis://',
  );
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/k8s/base');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'deployment.yaml'), 'REPORTS_DATABASE_CONFIG_OPT_IN=true\n');
  }, 'REPORTS_DATABASE_CONFIG_OPT_IN');
});
