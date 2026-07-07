import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath =
  'tools/architecture/check-phase-4a-topology-alerts-recordings-health-source.mjs';
const artifactPath =
  'artifacts/architecture/phase-4a-topology-alerts-recordings-health-result.json';
const reportPath = 'docs/architecture/phase-4a-topology-alerts-recordings-health-result.md';
const healthPaths = [
  'services/topology/src/health/topology-health.controller.ts',
  'services/alerts/src/health/alerts-health.controller.ts',
  'services/recordings/src/health/recordings-health.controller.ts',
];

const requiredCheckerFragments = [
  '4A-D',
  'topology-alerts-recordings-runtime-health-readiness',
  'servicesImplemented',
  'tcpHealthCommandsImplemented',
  'serviceSourceChanged',
  'HealthResponse',
  'tenantSafety',
  'externalContractSafety',
  'tenantDataExposed',
  'tenantAuthorizationBypassed',
  'crossTenantVisibilityClaimed',
  'externalContractsChangedByHealth',
  'secretsExposedByHealth',
  'topologyReadyChecksDatabaseConnection',
  'alertsReadyChecksDatabaseConnection',
  'recordingsReadyChecksDatabaseConnection',
  'healthChecksQueryTenantData',
  'mongoose-not-connected',
  'topology-deep-dependency-check-not-implemented',
  'alerts-deep-dependency-check-not-implemented',
  'recordings-deep-dependency-check-not-implemented',
  'BEGIN PRIVATE KEY',
  'eyJ',
  '.eyJ',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
  'REPORTS_DATABASE_CONFIG_OPT_IN',
  'reports-db-opt-in',
];

function readRequiredSource(filePath) {
  assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  return readFileSync(filePath, 'utf8');
}

function assertContains(source, expectedFragment, label) {
  assert.match(
    source,
    new RegExp(expectedFragment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    `${label} must include ${expectedFragment}`,
  );
}

test('Phase 4A-D source guardrail files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath, ...healthPaths]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker enforces runtime, tenant, external, secret, and production gates', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const fragment of requiredCheckerFragments) {
    assertContains(checkerSource, fragment, 'checker');
  }
});

test('artifact records services and no deploy/probe/live mutation', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  assert.equal(artifact.phase, '4A-D');
  assert.deepEqual(artifact.servicesImplemented, ['topology', 'alerts', 'recordings']);
  assert.deepEqual(artifact.tcpHealthCommandsImplemented, [
    'health.live',
    'health.ready',
    'health.deep',
  ]);
  assert.equal(artifact.runtimeBehaviorChanged, true);
  assert.equal(artifact.serviceSourceChanged, true);
  assert.equal(artifact.runtimeSourceOnly, true);
  assert.equal(artifact.deploymentChanged, false);
  assert.equal(artifact.kubernetesProbeChanged, false);
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.productionConfigChanged, false);
  assert.equal(artifact.tenantSemanticsChanged, false);
  assert.equal(artifact.externalContractsChanged, false);
  assert.equal(artifact.tenantDataExposed, false);
  assert.equal(artifact.tenantAuthorizationBypassed, false);
  assert.equal(artifact.crossTenantVisibilityClaimed, false);
  assert.equal(artifact.externalContractsChangedByHealth, false);
  assert.equal(artifact.secretsExposedByHealth, false);
  assert.equal(artifact.healthChecksQueryTenantData, false);
});

test('health sources use HealthResponse and honest readiness fragments', () => {
  for (const filePath of healthPaths) {
    const source = readRequiredSource(filePath);

    for (const fragment of [
      '@MessagePattern({ cmd: HEALTH_LIVE_COMMAND })',
      '@MessagePattern({ cmd: HEALTH_READY_COMMAND })',
      '@MessagePattern({ cmd: HEALTH_DEEP_COMMAND })',
      '@InjectConnection()',
      'HealthResponse',
      'tenantSafety',
      'externalContractSafety',
      'tenantDataExposed: false',
      'externalContractsChanged: false',
      'readyState',
      'mongoose-not-connected',
    ]) {
      assertContains(source, fragment, filePath);
    }
  }
});

test('report documents boundaries, safety, rollback, and audit criteria', () => {
  const source = readRequiredSource(reportPath);

  for (const fragment of [
    'Phase 4A-D',
    'Runtime Source Boundary',
    'Per-Service Health Behavior',
    'Tenant Safety Behavior',
    'External Contract Safety Behavior',
    'Deployment-Neutral Readiness',
    'Rollback Note',
    'Audit Criteria',
  ]) {
    assertContains(source, fragment, 'report');
  }
});
