import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-4a-qa-kubernetes-probe-update-result.mjs';
const artifactPath = 'artifacts/architecture/phase-4a-qa-kubernetes-probe-update-result.json';
const reportPath = 'docs/architecture/phase-4a-qa-kubernetes-probe-update-result.md';
const inventoryJsonPath = 'artifacts/architecture/latest/architecture-inventory.json';
const inventoryMdPath = 'artifacts/architecture/latest/architecture-inventory.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-4a-e-b-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  const inventoryJson = join(dir, 'architecture-inventory.json');
  const inventoryMd = join(dir, 'architecture-inventory.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readReport());
  writeFileSync(inventoryJson, readFileSync(inventoryJsonPath, 'utf8'));
  writeFileSync(inventoryMd, readFileSync(inventoryMdPath, 'utf8'));
  return { dir, artifact, report, inventoryJson, inventoryMd };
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
      '--inventory-json',
      fixture.inventoryJson,
      '--inventory-md',
      fixture.inventoryMd,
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

test('Phase 4A-E-B evidence files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 4A-E-B QA Kubernetes probe update evidence passed/);
});

test('artifact records required QA target and patched services', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '4A-E-B');
  assert.equal(artifact.projectId, 'veyviz-qa');
  assert.equal(artifact.cluster, 'veyviz-qa-gke-asia-south1');
  assert.equal(artifact.namespace, 'veyviz-qa');
  assert.deepEqual(artifact.servicesPatched, ['api-gateway', 'reports']);
  assert.deepEqual(artifact.patchOrder, ['reports-service', 'api-gateway']);
  assert.equal(artifact.apiGatewayLivenessPath, '/health/live');
  assert.equal(artifact.apiGatewayReadinessPath, '/health/ready');
  assert.equal(artifact.reportsLivenessCommand, 'health.live');
  assert.equal(artifact.reportsReadinessCommand, 'health.ready');
});

test('checker rejects phase, target, scope, service, order, probe, rollout, and health drift', () => {
  expectFailure((fixture) => mutateArtifact(fixture, (a) => (a.phase = '4A-E-A')), 'phase');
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
    (fixture) => mutateArtifact(fixture, (a) => a.servicesPatched.push('topology')),
    'servicesPatched',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (a) => (a.patchOrder = ['api-gateway', 'reports-service'])),
    'patchOrder',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.apiGatewayReadinessPath = '/health/deep')),
    'apiGatewayReadinessPath',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.reportsReadinessCommand = 'health.deep')),
    'reportsReadinessCommand',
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

test('checker rejects rxjs, proxy, exposure, production, source, tenant, external, and NATS drift', () => {
  for (const [key, value] of [
    ['reportsExecProbePreflightPassed', false],
    ['reportsExecProbeUsesRootRxjs', true],
    ['reportsExecProbeUsesObservableSubscribe', false],
    ['reportsExecProbeRequiresNestMicroservicesOnly', false],
    ['reportsMicroservicesResolvable', false],
    ['reportsReadinessTcpSocketRemoved', false],
    ['noProxyUsedForExecOnly', false],
    ['proxyConfigChanged', true],
    ['apiGatewayPatchedAfterReportsPreflight', false],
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
    ['topologyAlertsRecordingsTouched', true],
    ['rollbackPerformed', true],
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (a) => (a[key] = value)), key);
  }
});

test('checker rejects secret-looking fragments, production markers, and stale temp probe paths', () => {
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/k8s/base');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'deployment.yaml'), 'REPORTS_DATABASE_CONFIG_OPT_IN=true\n');
  }, 'REPORTS_DATABASE_CONFIG_OPT_IN');
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.inventoryJson,
        `${readFileSync(fixture.inventoryJson, 'utf8')}\n"tmp/phase-4a-e-b-reports-probe-patch.yaml"\n`,
      ),
    'phase-4a-e-b-reports-probe-patch.yaml',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.inventoryMd,
        `${readFileSync(fixture.inventoryMd, 'utf8')}\ntmp\\phase-4a-e-b-reports-probe-patch.yaml\n`,
      ),
    'tmp\\\\phase-4a-e-b-reports-probe-patch',
  );
});
