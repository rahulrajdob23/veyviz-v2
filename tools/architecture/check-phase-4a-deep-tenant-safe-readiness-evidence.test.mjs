import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-4a-deep-tenant-safe-readiness-evidence.mjs';
const artifactPath = 'artifacts/architecture/phase-4a-deep-tenant-safe-readiness-evidence.json';
const reportPath = 'docs/architecture/phase-4a-deep-tenant-safe-readiness-evidence.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-4a-f-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 4A-F evidence files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 4A-F deep tenant-safe readiness evidence passed/);
});

test('artifact records required phase, target, no live mutation, and closure readiness', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '4A-F');
  assert.equal(artifact.projectId, 'veyviz-qa');
  assert.equal(artifact.cluster, 'veyviz-qa-gke-asia-south1');
  assert.equal(artifact.namespace, 'veyviz-qa');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.phase4aClosureReady, true);
});

test('checker rejects phase, target, mutation, and closure drift', () => {
  expectFailure((fixture) => mutateArtifact(fixture, (a) => (a.phase = '4A-E-D')), 'phase');
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.projectId = 'veyviz-prod')),
    'projectId',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.liveMutationPerformed = true)),
    'liveMutationPerformed',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.phase4aClosureReady = false)),
    'phase4aClosureReady',
  );
});

test('checker requires API Gateway health statuses', () => {
  for (const key of ['apiHealthCompatibilityStatus', 'liveStatus', 'readyStatus', 'deepStatus']) {
    expectFailure(
      (fixture) => mutateArtifact(fixture, (a) => (a.apiGatewayHealth[key] = 503)),
      `apiGatewayHealth.${key}`,
    );
  }
});

test('checker requires all service TCP health statuses and safety fields', () => {
  for (const serviceKey of [
    'reportsTcpHealth',
    'topologyTcpHealth',
    'alertsTcpHealth',
    'recordingsTcpHealth',
  ]) {
    expectFailure(
      (fixture) => mutateArtifact(fixture, (a) => (a[serviceKey].liveStatus = 'warn')),
      `${serviceKey}.liveStatus`,
    );
    expectFailure(
      (fixture) => mutateArtifact(fixture, (a) => (a[serviceKey].readyStatus = 'fail')),
      `${serviceKey}.readyStatus`,
    );
    expectFailure(
      (fixture) => mutateArtifact(fixture, (a) => (a[serviceKey].deepStatus = 'fail')),
      `${serviceKey}.deepStatus`,
    );
    expectFailure(
      (fixture) =>
        mutateArtifact(fixture, (a) => (a[serviceKey].tenantSafetyFalseFieldsPresent = false)),
      `${serviceKey}.tenantSafetyFalseFieldsPresent`,
    );
    expectFailure(
      (fixture) =>
        mutateArtifact(
          fixture,
          (a) => (a[serviceKey].externalContractSafetyFalseFieldsPresent = false),
        ),
      `${serviceKey}.externalContractSafetyFalseFieldsPresent`,
    );
  }
});

test('checker requires Kubernetes probe evidence', () => {
  for (const key of [
    'apiGatewayLivenessPath',
    'apiGatewayReadinessPath',
    'reportsLivenessCommand',
    'reportsReadinessCommand',
    'topologyLivenessCommand',
    'topologyReadinessCommand',
    'alertsLivenessCommand',
    'alertsReadinessCommand',
    'recordingsLivenessCommand',
    'recordingsReadinessCommand',
  ]) {
    expectFailure(
      (fixture) => mutateArtifact(fixture, (a) => (a.kubernetesProbeEvidence[key] = 'wrong')),
      `kubernetesProbeEvidence.${key}`,
    );
  }
});

test('checker rejects tenant, secret, contract, exposure, source, deploy, and runtime drift', () => {
  for (const key of [
    'tenantDataQueried',
    'tenantDataPrinted',
    'tenantAuthorizationBypassed',
    'crossTenantVisibilityClaimed',
    'tenantSemanticsChanged',
    'secretValuesPrinted',
    'mongoUriPrinted',
    'redisUrlPrinted',
    'serviceClientMaterialPrinted',
    'mtlsMaterialPrinted',
    'externalContractsChanged',
    'externalAiDirectInternalTcpContractCreated',
    'publicIngressCreated',
    'loadBalancerServiceCreated',
    'nodePortServiceCreated',
    'productionConfigChanged',
    'serviceSourceChanged',
    'deploymentManifestChanged',
    'imageChanged',
    'dbMutationPerformed',
    'secretMutationPerformed',
    'iamMutationPerformed',
    'natsOrServiceMeshAdded',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (a) => (a[key] = true)), key);
  }
});

test('checker rejects secret-looking fragments and protected production markers', () => {
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\ntoken=value\n`),
    'token=',
  );
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/k8s/base');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'deployment.yaml'), 'REPORTS_DATABASE_CONFIG_OPT_IN=true\n');
  }, 'REPORTS_DATABASE_CONFIG_OPT_IN');
});
