import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath =
  'tools/architecture/check-qa-architecture-handoff-and-deferred-track-decision.mjs';
const artifactPath =
  'artifacts/architecture/qa-architecture-handoff-and-deferred-track-decision.json';
const reportPath = 'docs/architecture/qa-architecture-handoff-and-deferred-track-decision.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-4b-a-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 4B-A handoff decision files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current handoff decision evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 4B-A QA architecture handoff decision check passed/);
});

test('artifact records required phase, target, and read-only scope', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '4B-A');
  assert.equal(
    artifact.objective,
    'qa-architecture-handoff-non-regression-and-deferred-track-decision',
  );
  assert.equal(artifact.projectId, 'veyviz-qa');
  assert.equal(artifact.cluster, 'veyviz-qa-gke-asia-south1');
  assert.equal(artifact.namespace, 'veyviz-qa');
  assert.equal(artifact.liveMutationPerformed, false);
});

test('checker rejects phase and live mutation drift', () => {
  expectFailure((fixture) => mutateArtifact(fixture, (a) => (a.phase = '4A-Y')), 'phase');
  expectFailure(
    (fixture) => mutateArtifact(fixture, (a) => (a.liveMutationPerformed = true)),
    'liveMutationPerformed',
  );
});

test('checker requires handoff, non-regression, prerequisite, and retention flags', () => {
  for (const key of [
    'qaRuntimeHandoffComplete',
    'externalContractNonRegressionComplete',
    'publicIngressPrerequisitesDocumented',
    'qaRuntimeDependencyRetentionDecisionDocumented',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (a) => (a[key] = false)), key);
  }
});

test('checker rejects future implementation approvals', () => {
  for (const key of [
    'publicIngressApproved',
    'qaCleanupExecutionApproved',
    'productionPromotionApproved',
    'observabilityImplementationApproved',
    'natsImplementationApproved',
    'cqrsSagaReadModelImplementationApproved',
    'dbExpansionApproved',
    'serviceMeshApproved',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (a) => (a[key] = true)), key);
  }
});

test('checker rejects tenant, external, production, source, deploy, and public drift', () => {
  for (const key of [
    'tenantSemanticsChanged',
    'externalContractsChanged',
    'productionConfigChanged',
    'serviceSourceChanged',
    'deploymentManifestChanged',
    'publicExposureChanged',
    'secretValuesPrinted',
    'tenantDataQueried',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (a) => (a[key] = true)), key);
  }
});

test('checker enforces handoff items and deferred tracks', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (a) =>
          (a.operatorHandoffIncludes = a.operatorHandoffIncludes.filter(
            (v) => v !== 'inspection commands',
          )),
      ),
    'operatorHandoffIncludes',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (a) => (a.deferredTracks = a.deferredTracks.filter((v) => v !== 'production promotion')),
      ),
    'deferredTracks',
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
