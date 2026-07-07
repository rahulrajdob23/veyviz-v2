import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12b-legal-service-extraction-foundation.mjs';
const artifactPath = 'artifacts/architecture/phase-12b-legal-service-extraction-foundation.json';
const reportPath = 'docs/architecture/phase-12b-legal-service-extraction-foundation.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-12b-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 12B files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 12B legal extraction foundation', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 12B legal service extraction foundation check passed/);
});

test('artifact records no live, route, tenant, mTLS, Secret, or IAM mutation', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '12B');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.productionReady, false);
  assert.equal(artifact.externalRouteChanged, false);
  assert.equal(artifact.tenantSemanticsChanged, false);
  assert.equal(artifact.routeOrCommandRenamed, false);
  assert.equal(artifact.mtlsOrCertificateBehaviorChanged, false);
  assert.equal(artifact.secretOrIamMutated, false);
  assert.equal(artifact.currentService, 'topology-service');
  assert.equal(artifact.targetService, 'legal-service');
});

test('artifact captures legal commands, models, behavior, and policy-audit dependency', () => {
  const artifact = readArtifact();
  assert.deepEqual(artifact.legalBoundary.commands, [
    'legal.documents.current',
    'legal.acceptance.status',
    'legal.acceptance.accept',
    'legal.acceptance.audit.list',
  ]);
  assert.deepEqual(artifact.legalBoundary.documentTypes, [
    'terms_and_conditions',
    'privacy_policy',
    'ai_acceptable_use_policy',
  ]);
  assert.deepEqual(artifact.legalBoundary.dataModels, [
    'LegalDocumentEntity',
    'LegalAcceptanceEntity',
  ]);
  assert.equal(artifact.legalBoundary.policyAuditDependency.preserved, true);
  assert.equal(artifact.legalBoundary.policyAuditDependency.futureOwner, 'policy-audit-service');
});

test('checker rejects behavior drift and ownership drift', () => {
  for (const key of [
    'liveMutationPerformed',
    'productionReady',
    'externalRouteChanged',
    'tenantSemanticsChanged',
    'routeOrCommandRenamed',
    'mtlsOrCertificateBehaviorChanged',
    'secretOrIamMutated',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.targetService = 'topology-service';
      }),
    'targetService',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.legalBoundary.commands = ['legal.documents.current'];
      }),
    'commands',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.legalBoundary.policyAuditDependency.preserved = false;
      }),
    'policyAuditDependency',
  );
});

test('checker rejects report gaps, secret fragments, forbidden source markers, and non-owned changes', () => {
  expectFailure(
    (fixture) => writeFileSync(fixture.report, readReport().replace('Legal Boundary', 'Notes')),
    'Legal Boundary',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'services/topology/src');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'mutated.ts'), 'PHASE_12B_LIVE_MUTATION\n');
  }, 'PHASE_12B_LIVE_MUTATION');
});
