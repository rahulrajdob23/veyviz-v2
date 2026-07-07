import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-4a-health-readiness-foundation.mjs';
const artifactPath = 'artifacts/architecture/phase-4a-health-readiness-foundation.json';
const reportPath = 'docs/architecture/phase-4a-health-readiness-foundation.md';

const requiredCheckerFragments = [
  '4A-A',
  'foundationOnly',
  'runtimeBehaviorChanged',
  'serviceSourceChanged',
  'deploymentChanged',
  'liveMutationPerformed',
  'productionConfigChanged',
  'tenantSemanticsChanged',
  'externalContractsChanged',
  'natsOrServiceMeshAdded',
  'healthModel',
  'liveness',
  'readiness',
  'dependencyReadiness',
  'deepReadiness',
  '/health/live',
  '/health/ready',
  '/health/deep',
  'cmd: health.live',
  'cmd: health.ready',
  'cmd: health.deep',
  'tenantSafetyRules',
  'externalContractRules',
  'futureImplementationSequence',
  'explicitlyOutOfScope',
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

const requiredServices = [
  'api-gateway',
  'reports',
  'alerts',
  'recordings',
  'analytics',
  'topology',
  'watchlist',
  'forensics',
  'lpr',
  'operations-ledger',
  'device-identity',
  'runtime-config',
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

test('Phase 4A-A health readiness foundation files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker enforces foundation, runtime, tenant, contract, secret, and production path gates', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of requiredCheckerFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('artifact records foundation-only phase and no runtime/deployment mutation', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  assert.equal(artifact.phase, '4A-A');
  assert.equal(artifact.foundationOnly, true);
  assert.equal(artifact.runtimeBehaviorChanged, false);
  assert.equal(artifact.serviceSourceChanged, false);
  assert.equal(artifact.deploymentChanged, false);
  assert.equal(artifact.liveMutationPerformed, false);
});

test('artifact records no production, tenant, external, NATS, or service mesh changes', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  assert.equal(artifact.productionConfigChanged, false);
  assert.equal(artifact.tenantSemanticsChanged, false);
  assert.equal(artifact.externalContractsChanged, false);
  assert.equal(artifact.natsOrServiceMeshAdded, false);
});

test('artifact defines the required health model', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  assert.equal(typeof artifact.healthModel.liveness, 'string');
  assert.equal(typeof artifact.healthModel.readiness, 'string');
  assert.equal(typeof artifact.healthModel.dependencyReadiness, 'string');
  assert.equal(typeof artifact.healthModel.deepReadiness, 'string');
});

test('artifact defines future HTTP paths and TCP commands', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  for (const path of ['/health/live', '/health/ready', '/health/deep']) {
    assert.equal(artifact.requiredFutureHttpPaths.includes(path), true);
  }

  for (const command of ['cmd: health.live', 'cmd: health.ready', 'cmd: health.deep']) {
    assert.equal(artifact.requiredFutureTcpHealthShape.includes(command), true);
  }
});

test('artifact defines tenant safety and external contract rules', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  for (const rule of [
    'health responses must not expose tenant data',
    'health checks must not bypass tenant authorization',
    'DB isolation does not replace tenant authorization',
  ]) {
    assert.equal(artifact.tenantSafetyRules.includes(rule), true);
  }

  for (const rule of [
    'external AI/service-client/mTLS/Redis contracts must remain unchanged',
    'external AI services must not call internal Nest TCP services directly',
  ]) {
    assert.equal(artifact.externalContractRules.includes(rule), true);
  }
});

test('artifact defines future implementation sequence and out-of-scope list', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  assert.equal(
    artifact.futureImplementationSequence.includes(
      '4A-B implement shared health contract types and source-level guardrails only',
    ),
    true,
  );
  assert.equal(artifact.explicitlyOutOfScope.includes('service source changes in 4A-A'), true);
  assert.equal(artifact.explicitlyOutOfScope.includes('Kubernetes probe changes in 4A-A'), true);
});

test('report covers TCP insufficiency, tenant-safe readiness, external contracts, and services', () => {
  const reportSource = readRequiredSource(reportPath);

  for (const expectedFragment of [
    'TCP-only health is insufficient',
    'tenant-safe readiness',
    'External AI services must not call internal Nest TCP services directly',
    'DB isolation does not replace tenant authorization',
  ]) {
    assertContains(reportSource, expectedFragment, 'report');
  }

  for (const service of requiredServices) {
    assertContains(reportSource, service, 'report');
  }
});

test('artifact and report do not contain committed credential material', () => {
  const forbiddenFragments = [
    'BEGIN PRIVATE KEY',
    'eyJ',
    '.eyJ',
    'password=',
    'token=',
    'secretPayload',
    'kubeconfig',
    'mongodb://',
    'mongodb+srv://',
  ];

  for (const filePath of [artifactPath, reportPath]) {
    const source = readRequiredSource(filePath);
    for (const forbiddenFragment of forbiddenFragments) {
      assert.equal(
        source.includes(forbiddenFragment),
        false,
        `${filePath} must not include ${forbiddenFragment}`,
      );
    }
  }
});
