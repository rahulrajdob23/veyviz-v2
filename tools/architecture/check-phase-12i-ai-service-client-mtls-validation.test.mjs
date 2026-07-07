#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12i-ai-service-client-mtls-validation.mjs';
const artifactPath = 'artifacts/architecture/phase-12i-ai-service-client-mtls-validation.json';
const reportPath = 'docs/architecture/phase-12i-ai-service-client-mtls-validation.md';
const harnessPath = 'tools/architecture/phase-12i-synthetic-external-ai-ingest-harness.mjs';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function createFixture() {
  const dir = join(tmpdir(), `phase-12i-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
  return { dir, artifact, report };
}

function expectFailure(mutator, expectedFragment) {
  const fixture = createFixture();
  try {
    const artifact = JSON.parse(readFileSync(fixture.artifact, 'utf8'));
    mutator(artifact);
    writeFileSync(fixture.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
    const result = spawnSync(
      process.execPath,
      [checkerPath, '--artifact', fixture.artifact, '--report', fixture.report],
      { encoding: 'utf8' },
    );
    assert.notEqual(result.status, 0, 'checker should fail');
    assert.match(`${result.stdout}\n${result.stderr}`, new RegExp(expectedFragment));
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
}

test('Phase 12I evidence files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath, harnessPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 12I runtime proof evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 12I AI\/service-client\/mTLS validation check passed/);
});

test('artifact records runtime proof but not final production readiness', () => {
  const artifact = readArtifact();
  assert.equal(artifact.statusClass, 'runtime-proof');
  assert.equal(artifact.liveProofPassed, true);
  assert.equal(artifact.productionReady, false);
  assert.equal(artifact.externalAiIngestValidated, 'runtime-proof');
  assert.equal(artifact.mtlsContractValidated, 'runtime-proof');
  assert.equal(artifact.tenantScopingValidated, 'runtime-proof');
  assert.equal(artifact.syntheticExternalAiHarnessLiveRunStatus, 'pass');
  assert.equal(artifact.syntheticExternalAiHarnessTenantAPositiveValidated, true);
  assert.equal(artifact.syntheticExternalAiHarnessTenantBNegativeValidated, true);
  assert.equal(artifact.syntheticExternalAiHarnessNoClientCertRejected, true);
  assert.equal(artifact.syntheticExternalAiHarnessLprReadModelMaterialized, true);
  assert.equal(artifact.syntheticExternalAiHarnessUiVisibilityValidated, true);
  assert.equal(artifact.auditEvidenceObserved, true);
  assert.equal(artifact.metricsEvidenceObserved, true);
  assert.equal(artifact.traceCorrelationEvidenceObserved, true);
  assert.equal(artifact.qaHelmReleaseRevision, 67);
  assert.equal(artifact.qaRuntimePatchHelmReleaseRevision, 9);
});

test('checker rejects fake readiness, DNS-only proof, and secret drift', () => {
  expectFailure((artifact) => (artifact.productionReady = true), 'productionReady');
  expectFailure((artifact) => (artifact.statusClass = 'blocked'), 'statusClass');
  expectFailure((artifact) => (artifact.liveProofPassed = false), 'liveProofPassed');
  expectFailure(
    (artifact) => (artifact.publicIngestDnsOnlyAcceptedForCompletion = true),
    'publicIngestDnsOnlyAcceptedForCompletion',
  );
  expectFailure(
    (artifact) => (artifact.publicIngestHandshakeOnlyAcceptedForCompletion = true),
    'publicIngestHandshakeOnlyAcceptedForCompletion',
  );
  expectFailure(
    (artifact) => (artifact.syntheticExternalAiHarnessTenantBNegativeValidated = false),
    'syntheticExternalAiHarnessTenantBNegativeValidated',
  );
  expectFailure(
    (artifact) => (artifact.syntheticExternalAiHarnessUiVisibilityValidated = false),
    'syntheticExternalAiHarnessUiVisibilityValidated',
  );
  expectFailure(
    (artifact) => (artifact.metricsEvidenceObserved = false),
    'metricsEvidenceObserved',
  );
  expectFailure(
    (artifact) => (artifact.traceCorrelationEvidenceObserved = false),
    'traceCorrelationEvidenceObserved',
  );
  expectFailure((artifact) => (artifact.secretValuesPrinted = true), 'secretValuesPrinted');
  expectFailure(
    (artifact) => (artifact.qaHelmAppliedDigests.apiGateway = 'sha256:bad'),
    'qaHelmAppliedDigests.apiGateway',
  );
});
