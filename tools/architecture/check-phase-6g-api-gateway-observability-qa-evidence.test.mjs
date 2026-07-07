import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-6g-api-gateway-observability-qa-evidence.mjs';
const artifactPath = 'artifacts/architecture/phase-6g-api-gateway-observability-qa-evidence.json';
const reportPath = 'docs/architecture/phase-6g-api-gateway-observability-qa-evidence.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-6g-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 6G files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 6G QA evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 6G API Gateway observability QA evidence check passed/);
});

test('artifact records read-only api-gateway validation boundary', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '6G');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.readOnlyQaInspectionPerformed, true);
  assert.equal(artifact.serviceValidated, 'api-gateway');
  assert.equal(artifact.deploymentValidated, 'api-gateway');
  assert.equal(artifact.apiGatewayReady, true);
  assert.equal(artifact.apiGatewayServiceType, 'ClusterIP');
  assert.equal(artifact.ingressObserved, false);
});

test('artifact records tenant-safe annotation evidence and blocked expansion', () => {
  const artifact = readArtifact();
  assert.equal(artifact.tenantSafeMetadataAnnotationsObserved, true);
  assert.equal(artifact.otelEndpointConfigured, false);
  assert.equal(artifact.observabilityExpansionApproved, false);
  assert.equal(artifact.natsDecisionUnlocked, false);
  assert.equal(artifact.cqrsSagaDecisionUnlocked, false);
  assert.deepEqual(artifact.tenantSafeMetadataAnnotationFields, [
    'observability.veyviz.com/phase',
    'observability.veyviz.com/enabled',
    'observability.veyviz.com/otel-enabled',
    'observability.veyviz.com/service-name',
    'observability.veyviz.com/backend',
    'observability.veyviz.com/otlp-protocol',
    'observability.veyviz.com/tenant-safe',
    'observability.veyviz.com/redaction-rules',
    'observability.veyviz.com/endpoint-configured',
    'observability.veyviz.com/scope',
  ]);
});

test('checker rejects live mutation, instrumentation, and runtime component drift', () => {
  for (const key of [
    'liveMutationPerformed',
    'newInstrumentationAdded',
    'otelSdkAddedByThisPhase',
    'collectorAdded',
    'exporterAdded',
    'sidecarAdded',
    'agentAdded',
    'otherServicesTouched',
    'productionConfigChanged',
    'serviceSourceChanged',
    'deploymentManifestChanged',
    'tenantSemanticsChanged',
    'tenantAuthorizationChanged',
    'externalContractsChanged',
    'publicIngressCreated',
    'loadBalancerServiceCreated',
    'nodePortServiceCreated',
    'natsImplemented',
    'serviceMeshAdded',
    'cqrsOrSagaImplemented',
    'globalObservabilityImplemented',
    'observabilityExpansionApproved',
    'natsDecisionUnlocked',
    'cqrsSagaDecisionUnlocked',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects unsafe telemetry evidence', () => {
  for (const key of [
    'rawLogsCommitted',
    'rawLogsPersistedInArtifact',
    'secretValuesDecoded',
    'secretValuesPrinted',
    'tenantPayloadsLogged',
    'mongoUriObserved',
    'redisUrlObserved',
    'jwtObserved',
    'bearerTokenObserved',
    'privateKeyObserved',
    'serviceClientMaterialObserved',
    'mtlsMaterialObserved',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.tenantSafeMetadataAnnotationsObserved = false),
      ),
    'tenantSafeMetadataAnnotationsObserved',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.tenantSafeMetadataAnnotationFields = [])),
    'tenantSafeMetadataAnnotationFields',
  );
});

test('checker enforces health, report sections, secret scans, and protected paths', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.apiGatewayHttpHealth.deepStatus = 'pass')),
    'apiGatewayHttpHealth.deepStatus',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.apiGatewayHttpHealth.deepHttpStatus = 500)),
    'apiGatewayHttpHealth.deepHttpStatus',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replaceAll('Why Observability Expansion Remains Blocked', 'Expansion'),
      ),
    'Why Observability Expansion Remains Blocked',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBearer example\n`),
    'Bearer ',
  );
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/k8s/base/api-gateway');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'deployment.yaml'), 'API_GATEWAY_OBSERVABILITY_ENABLED\n');
  }, 'API_GATEWAY_OBSERVABILITY_ENABLED');
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/helm/veyviz-hub');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'values.yaml'), 'REPORTS_DATABASE_CONFIG_OPT_IN\n');
  }, 'REPORTS_DATABASE_CONFIG_OPT_IN');
});
