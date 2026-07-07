import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12e-legal-live-health-rollout.mjs';
const artifactPath = 'artifacts/architecture/phase-12e-legal-live-health-rollout.json';
const reportPath = 'docs/architecture/phase-12e-legal-live-health-rollout.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function finalizedArtifact() {
  const artifact = readArtifact();
  artifact.image.digest = `sha256:${'a'.repeat(64)}`;
  for (const kind of ['live', 'ready', 'deep']) {
    artifact.healthProof[kind].statusCode = 200;
    artifact.healthProof[kind].serviceId = 'legal';
    artifact.healthProof[kind].kind = kind;
  }
  return artifact;
}

function createFixture() {
  const dir = join(tmpdir(), `phase-12e-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(finalizedArtifact(), null, 2)}\n`);
  writeFileSync(report, readReport());
  return { dir, artifact, report };
}

function runChecker(fixture) {
  return spawnSync(
    process.execPath,
    [checkerPath, '--artifact', fixture.artifact, '--report', fixture.report],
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

test('Phase 12E owned files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes finalized Phase 12E rollout evidence fixture', () => {
  const fixture = createFixture();
  try {
    const result = runChecker(fixture);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Phase 12E legal live health rollout check passed/);
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('checked-in artifact records final live-only rollout evidence', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '12E');
  assert.equal(artifact.targetService, 'legal-service');
  assert.equal(artifact.liveMutationPerformed, true);
  assert.equal(artifact.mutationScope, 'veyviz-qa only');
  assert.match(artifact.image.digest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(artifact.kubernetes.serviceType, 'ClusterIP');
  assert.equal(artifact.kubernetes.publicIngressCreated, false);
  assert.equal(artifact.kubernetes.apiGatewayRouteSwitched, false);
  assert.equal(artifact.kubernetes.topologyTrafficSwitched, false);
  assert.equal(artifact.kubernetes.databaseMigrationPerformed, false);
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(artifact.healthProof).map(([kind, proof]) => [
        kind,
        {
          statusCode: proof.statusCode,
          serviceId: proof.serviceId,
          kind: proof.kind,
        },
      ]),
    ),
    {
      live: { statusCode: 200, serviceId: 'legal', kind: 'live' },
      ready: { statusCode: 200, serviceId: 'legal', kind: 'ready' },
      deep: { statusCode: 200, serviceId: 'legal', kind: 'deep' },
    },
  );
});

test('checker rejects topology, API, DB, public ingress, policy-audit, and data drift', () => {
  for (const key of [
    'publicIngressCreated',
    'apiGatewayRouteSwitched',
    'topologyTrafficSwitched',
    'databaseMigrationPerformed',
    'policyAuditBehaviorChanged',
    'customerDataAccessed',
  ]) {
    expectFailure(
      (fixture) =>
        mutateArtifact(fixture, (artifact) => {
          artifact.kubernetes[key] = true;
        }),
      key,
    );
  }
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.kubernetes.serviceType = 'LoadBalancer';
      }),
    'serviceType',
  );
});

test('checker rejects missing digest and incomplete health proof', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.image.digest = 'PENDING';
      }),
    'image.digest',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.healthProof.deep.statusCode = 503;
      }),
    'healthProof.deep.statusCode',
  );
});

test('checker rejects report gaps and secret fragments', () => {
  expectFailure(
    (fixture) => writeFileSync(fixture.report, readReport().replace('## Rollback', '## Undo')),
    '## Rollback',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});
