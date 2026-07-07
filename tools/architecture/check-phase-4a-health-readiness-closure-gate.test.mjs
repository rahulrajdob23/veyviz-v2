import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-4a-health-readiness-closure-gate.mjs';
const artifactPath = 'artifacts/architecture/phase-4a-health-readiness-closure-gate.json';
const reportPath = 'docs/architecture/phase-4a-health-readiness-closure-gate.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-4a-y-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 4A-Y closure files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current closure evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 4A-Y health readiness closure gate passed/);
});

test('artifact records required phase, target, no live mutation, and closure', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '4A-Y');
  assert.equal(artifact.projectId, 'veyviz-qa');
  assert.equal(artifact.cluster, 'veyviz-qa-gke-asia-south1');
  assert.equal(artifact.namespace, 'veyviz-qa');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.phase4aClosed, true);
  assert.equal(artifact.healthReadinessTrackComplete, true);
});

test('checker rejects phase, mutation, and closure drift', () => {
  expectFailure((fixture) => mutateArtifact(fixture, (a) => (a.phase = '4A-F')), 'phase');
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.liveMutationPerformed = true)),
    'liveMutationPerformed',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.phase4aClosed = false)),
    'phase4aClosed',
  );
});

test('checker requires completion flags', () => {
  for (const key of [
    'healthFoundationComplete',
    'sharedHealthContractsComplete',
    'reportsApiGatewayRuntimeHealthComplete',
    'topologyAlertsRecordingsRuntimeHealthComplete',
    'qaHealthImageRolloutComplete',
    'qaApiGatewayReportsProbeUpdateComplete',
    'qaTopologyAlertsRecordingsRolloutComplete',
    'qaTopologyAlertsRecordingsProbeUpdateComplete',
    'deepTenantSafeReadinessEvidenceComplete',
    'apiGatewayHealthReady',
    'reportsHealthReady',
    'topologyHealthReady',
    'alertsHealthReady',
    'recordingsHealthReady',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (a) => (a[key] = false)), key);
  }
});

test('checker requires service exposure false fields', () => {
  for (const key of [
    'publicIngressCreated',
    'loadBalancerServiceCreated',
    'nodePortServiceCreated',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (a) => (a[key] = true)), key);
  }
});

test('checker rejects production, source, deploy, tenant, and external drift', () => {
  for (const key of [
    'productionPromotionApproved',
    'productionConfigChanged',
    'serviceSourceChangedByThisPhase',
    'deploymentManifestChangedByThisPhase',
    'tenantSemanticsChanged',
    'externalContractsChanged',
    'externalAiDirectInternalTcpContractCreated',
    'tenantDataQueriedByThisPhase',
    'secretValuesPrinted',
    'mongoUriPrinted',
    'redisUrlPrinted',
    'serviceClientMaterialPrinted',
    'mtlsMaterialPrinted',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (a) => (a[key] = true)), key);
  }
});

test('checker rejects NATS, service mesh, CQRS, observability, and DB expansion drift', () => {
  for (const key of [
    'natsOrServiceMeshAdded',
    'cqrsOrSagaImplemented',
    'observabilityImplemented',
    'dbExpansionImplemented',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (a) => (a[key] = true)), key);
  }
});

test('checker enforces required deferrals and next roadmap candidates', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (a) =>
          (a.explicitlyDeferred = a.explicitlyDeferred.filter((v) => v !== 'production promotion')),
      ),
    'explicitlyDeferred',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (a) =>
          (a.nextRoadmapCandidates = a.nextRoadmapCandidates.filter(
            (v) => !v.startsWith('QA operator'),
          )),
      ),
    'nextRoadmapCandidates',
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
