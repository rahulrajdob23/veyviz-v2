import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-6f-api-gateway-observability-rollout.mjs';
const artifactPath = 'artifacts/architecture/phase-6f-api-gateway-observability-rollout.json';
const reportPath = 'docs/architecture/phase-6f-api-gateway-observability-rollout.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-6f-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 6F files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 6F rollout packet', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 6F API Gateway observability rollout check passed/);
});

test('artifact records api-gateway only live mutation scope', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '6F');
  assert.equal(artifact.liveMutationPerformed, true);
  assert.equal(artifact.deploymentPatched, 'api-gateway');
  assert.deepEqual(artifact.servicesTouched, ['api-gateway']);
  assert.deepEqual(artifact.deploymentsTouched, ['api-gateway']);
  assert.deepEqual(artifact.namespacesTouched, ['veyviz-qa']);
  assert.equal(artifact.otherServicesTouched, false);
  assert.equal(artifact.patchType, 'deployment-pod-template-annotations-only');
});

test('artifact records tenant-safe annotation metadata and rollout evidence', () => {
  const artifact = readArtifact();
  assert.equal(
    artifact.observabilityAnnotationMetadataLive['observability.veyviz.com/phase'],
    '6F',
  );
  assert.equal(
    artifact.observabilityAnnotationMetadataLive['observability.veyviz.com/service-name'],
    'api-gateway',
  );
  assert.equal(
    artifact.observabilityAnnotationMetadataLive['observability.veyviz.com/endpoint-configured'],
    'false',
  );
  assert.equal(artifact.rolloutReady, true);
  assert.equal(artifact.readyReplicas, 1);
  assert.equal(artifact.serviceType, 'ClusterIP');
  assert.equal(artifact.ingressObserved, false);
});

test('artifact records no source, image, secret, production, or global observability drift', () => {
  const artifact = readArtifact();
  for (const key of [
    'envPatched',
    'imageChanged',
    'imageBuiltOrPushed',
    'newInstrumentationAdded',
    'otelSdkAdded',
    'collectorAdded',
    'exporterAdded',
    'sidecarAdded',
    'agentAdded',
    'runtimeInstrumentationChanged',
    'serviceSourceChanged',
    'deploymentManifestChanged',
    'productionConfigChanged',
    'tenantSemanticsChanged',
    'tenantAuthorizationChanged',
    'externalContractsChanged',
    'publicIngressCreated',
    'loadBalancerServiceCreated',
    'nodePortServiceCreated',
    'dnsOrTlsChanged',
    'secretValuesDecoded',
    'secretValuesPrinted',
    'secretValuesPersistedInRepo',
    'rawLogsCommitted',
    'tenantPayloadsLogged',
    'tenantDataQueried',
    'tenantDataMoved',
    'dbMigrationPerformed',
    'dbSeedPerformed',
    'dbDeletePerformed',
    'dbUserCreated',
    'iamChanged',
    'secretCreatedOrChanged',
    'natsImplemented',
    'serviceMeshAdded',
    'cqrsOrSagaImplemented',
    'globalObservabilityImplemented',
  ]) {
    assert.equal(artifact[key], false, `${key} must remain false`);
  }
});

test('checker rejects wrong deployment, drift flags, and missing annotation metadata', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.deploymentPatched = 'reports-service')),
    'deploymentPatched',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.servicesTouched = ['api-gateway', 'reports-service']),
      ),
    'servicesTouched',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.imageChanged = true)),
    'imageChanged',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) =>
          (artifact.observabilityAnnotationMetadataLive['observability.veyviz.com/service-name'] =
            'reports-service'),
      ),
    'observabilityAnnotationMetadataLive',
  );
});

test('checker enforces health, report sections, secret scans, protected paths, and source scan', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.apiGatewayHttpHealth.readyStatus = 'warn')),
    'apiGatewayHttpHealth.readyStatus',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.apiGatewayHttpHealth.deepStatus = 'pass')),
    'apiGatewayHttpHealth.deepStatus',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, readReport().replaceAll('Runtime Scope', 'Scope')),
    'Runtime Scope',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/k8s/base/api-gateway');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'deployment.yaml'), 'API_GATEWAY_OTEL_ENABLED\n');
  }, 'API_GATEWAY_OTEL_ENABLED');
  expectFailure((fixture) => {
    const sourceDir = join(fixture.dir, 'services/api-gateway/src/config');
    mkdirSync(sourceDir, { recursive: true });
    writeFileSync(join(sourceDir, 'observability.module.ts'), 'ApiGatewayObservabilityModule\n');
  }, 'ApiGatewayObservabilityModule');
});
