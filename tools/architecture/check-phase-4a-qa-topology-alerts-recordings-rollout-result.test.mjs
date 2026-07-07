import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath =
  'tools/architecture/check-phase-4a-qa-topology-alerts-recordings-rollout-result.mjs';
const artifactPath =
  'artifacts/architecture/phase-4a-qa-topology-alerts-recordings-rollout-result.json';
const reportPath = 'docs/architecture/phase-4a-qa-topology-alerts-recordings-rollout-result.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-4a-e-c-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 4A-E-C evidence files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 4A-E-C QA topology alerts recordings rollout evidence passed/);
});

test('artifact records required QA target, services, Redis remediation, and health', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '4A-E-C');
  assert.equal(artifact.projectId, 'veyviz-qa');
  assert.equal(artifact.cluster, 'veyviz-qa-gke-asia-south1');
  assert.equal(artifact.namespace, 'veyviz-qa');
  assert.deepEqual(artifact.servicesRolledOut, ['topology', 'alerts', 'recordings']);
  assert.deepEqual(artifact.deploymentsCreatedOrUpdated, [
    'topology-service',
    'alerts-service',
    'recordings-service',
  ]);
  assert.deepEqual(artifact.servicesCreatedOrUpdated, [
    'topology-service',
    'alerts-service',
    'recordings-service',
  ]);
  assert.deepEqual(artifact.imagesBuiltAndPushed, ['topology', 'alerts', 'recordings']);
  assert.equal(artifact.topologyRedisRemediationApplied, true);
  assert.equal(artifact.topologyRedisUrlEnvValueRecorded, false);
  assert.equal(artifact.topologyFinalRolloutReady, true);
  assert.equal(artifact.topologyTcpHealth.readyStatus, 'pass');
  assert.equal(artifact.alertsTcpHealth.readyStatus, 'pass');
  assert.equal(artifact.recordingsTcpHealth.readyStatus, 'pass');
});

test('checker rejects phase, target, scope, service, rollout, and image drift', () => {
  expectFailure((fixture) => mutateArtifact(fixture, (a) => (a.phase = '4A-E-B')), 'phase');
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.projectId = 'veyviz-prod')),
    'projectId',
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
    (fixture) => mutateArtifact(fixture, (a) => a.servicesRolledOut.push('api-gateway')),
    'servicesRolledOut',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (a) => (a.servicesRolledOut = ['topology-service', 'alerts-service', 'recordings-service']),
      ),
    'servicesRolledOut',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => delete a.deploymentsCreatedOrUpdated),
    'deploymentsCreatedOrUpdated',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => delete a.servicesCreatedOrUpdated),
    'servicesCreatedOrUpdated',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (a) => (a.deploymentsCreatedOrUpdated = a.servicesRolledOut)),
    'deploymentsCreatedOrUpdated',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => a.imagesBuiltAndPushed.push('reports')),
    'imagesBuiltAndPushed',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.rolloutReady['topology-service'] = false)),
    'rolloutReady.topology-service',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.imageReferences.topology.digest = 'missing')),
    'sha256',
  );
});

test('checker rejects safety, secret, Redis, exposure, production, source, tenant, and external drift', () => {
  for (const [key, value] of [
    ['secretValuesDecoded', true],
    ['secretValuesPrinted', true],
    ['secretAliasesCreated', true],
    ['secretUpdated', true],
    ['secretManagerAccessed', true],
    ['topologyRedisExternalExposure', true],
    ['topologyRedisSecretCreated', true],
    ['topologyRedisAuthSecretUsed', true],
    ['topologyRedisStoresTenantData', true],
    ['topologyRedisProductionUse', true],
    ['topologyRedisUrlEnvValueRecorded', true],
    ['kubernetesProbeChanged', true],
    ['ingressCreated', true],
    ['loadBalancerServiceCreated', true],
    ['nodePortServiceCreated', true],
    ['productionConfigChanged', true],
    ['serviceSourceChanged', true],
    ['deploymentManifestChanged', true],
    ['tenantSemanticsChanged', true],
    ['externalContractsChanged', true],
    ['natsOrServiceMeshAdded', true],
    ['apiGatewayTouched', true],
    ['reportsTouched', true],
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (a) => (a[key] = value)), key);
  }
});

test('checker rejects health drift, secret-looking fragments, Redis value leakage, and production markers', () => {
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.topologyTcpHealth.liveStatus = 'fail')),
    'topologyTcpHealth.liveStatus',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.alertsTcpHealth.readyStatus = 'fail')),
    'alertsTcpHealth.readyStatus',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nredis://topology-health-redis\n`),
    'redis://topology-health-redis',
  );
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/k8s/base');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'deployment.yaml'), 'REPORTS_DATABASE_CONFIG_OPT_IN=true\n');
  }, 'REPORTS_DATABASE_CONFIG_OPT_IN');
});
