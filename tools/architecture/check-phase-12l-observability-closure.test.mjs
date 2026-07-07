#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12l-observability-closure.mjs';
const artifactPath = 'artifacts/architecture/phase-12l-observability-closure.json';
const reportPath = 'docs/architecture/phase-12l-observability-closure.md';
const sourcePath = 'libs/contracts/src/observability-boundary.ts';
const indexPath = 'libs/contracts/src/index.ts';
const helmObservabilityPath =
  'deploy/helm/veyviz-hub/templates/operations-ledger-observability.yaml';
const helmValuesPath = 'deploy/helm/veyviz-hub/values.yaml';
const runtimeProofPath = 'artifacts/architecture/phase-12l-runtime-observability-proof.json';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function createFixture() {
  const dir = join(tmpdir(), `phase-12l-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  const source = join(dir, 'observability-boundary.ts');
  const index = join(dir, 'index.ts');
  const helmObservability = join(dir, 'operations-ledger-observability.yaml');
  const helmValues = join(dir, 'values.yaml');
  const runtimeProof = join(dir, 'runtime-proof.json');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
  writeFileSync(source, readFileSync(sourcePath, 'utf8'));
  writeFileSync(index, readFileSync(indexPath, 'utf8'));
  writeFileSync(
    helmObservability,
    existsSync(helmObservabilityPath) ? readFileSync(helmObservabilityPath, 'utf8') : '',
  );
  writeFileSync(helmValues, readFileSync(helmValuesPath, 'utf8'));
  writeFileSync(runtimeProof, readFileSync(runtimeProofPath, 'utf8'));
  return { dir, artifact, report, source, index, helmObservability, helmValues, runtimeProof };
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
      '--source',
      fixture.source,
      '--index',
      fixture.index,
      '--helm-observability',
      fixture.helmObservability,
      '--helm-values',
      fixture.helmValues,
      '--runtime-proof',
      fixture.runtimeProof,
    ],
    { encoding: 'utf8' },
  );
}

function getKindDocument(source, kind) {
  const kindIndex = source.indexOf(`kind: ${kind}`);
  assert.notEqual(kindIndex, -1, `${kind} must exist`);
  const nextDocumentIndex = source.indexOf('\n---', kindIndex + 1);
  return nextDocumentIndex === -1
    ? source.slice(kindIndex)
    : source.slice(kindIndex, nextDocumentIndex);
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

test('Phase 12L files exist', () => {
  for (const filePath of [
    checkerPath,
    artifactPath,
    reportPath,
    sourcePath,
    helmObservabilityPath,
    helmValuesPath,
    runtimeProofPath,
  ]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 12L evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 12L observability closure check passed/);
});

test('artifact records catalog without fake runtime completion', () => {
  const artifact = readArtifact();
  assert.equal(artifact.statusClass, 'blocked');
  assert.equal(artifact.runtimeEndpointProofStatus, 'partial');
  assert.equal(artifact.liveProofPassed, false);
  assert.equal(artifact.phase, '12L');
  assert.equal(artifact.observabilityDecisionCompleted, true);
  assert.equal(artifact.serviceObservabilityCatalogCreated, true);
  assert.equal(artifact.reportsObservabilityLiveEvidence, true);
  assert.equal(artifact.apiGatewayObservabilityLiveEvidence, true);
  assert.equal(artifact.tenantSafeRuntimeHealthEvidenceCollected, true);
  assert.equal(
    artifact.runtimeHealthEvidenceScope,
    'tenant-safe live/ready/deep health probes and deployment metadata only; no raw logs, tenant payloads, tokens, cookies, or secret values committed',
  );
  assert.equal(artifact.legalServiceRuntimeHealthEvidence, true);
  assert.equal(artifact.lprServiceRuntimeHealthEvidence, true);
  assert.equal(artifact.policyAuditServiceRuntimeHealthEvidence, true);
  assert.equal(artifact.operationsLedgerServiceRuntimeHealthEvidence, true);
  assert.equal(artifact.operationsLedgerRuntimeTelemetrySourceReady, true);
  assert.equal(artifact.operationsLedgerRuntimeTelemetryDurableSourceReady, true);
  assert.equal(artifact.operationsLedgerRuntimeTelemetryHelmBacked, true);
  assert.equal(artifact.operationsLedgerPrometheusOperatorSelectorAligned, true);
  assert.equal(artifact.operationsLedgerRuntimeEndpointLiveProofPassed, true);
  assert.equal(artifact.operationsLedgerRuntimeMetricsEndpointProofPassed, true);
  assert.equal(
    artifact.operationsLedgerRuntimeEndpointLiveProofEnvironment,
    'gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1 namespace veyviz-qa',
  );
  assert.deepEqual(artifact.operationsLedgerRuntimeEndpointLiveProofMetricNames, [
    'operations_ledger_observability_contract_source_ready',
    'operations_ledger_observability_live_proof_passed',
    'operations_ledger_observability_tenant_safe_attributes_only',
  ]);
  assert.equal(artifact.operationsLedgerPodMonitoringLiveResourceCount, 1);
  assert.equal(artifact.operationsLedgerRulesLiveResourceCount, 1);
  assert.equal(artifact.operationsLedgerMetricsBackendScrapeProofPassed, true);
  assert.equal(artifact.operationsLedgerAlertRulePresenceLiveProofPassed, true);
  assert.equal(artifact.operationsLedgerAlertEvaluationProofPassed, true);
  assert.equal(artifact.operationsLedgerTraceQueryAttempted, true);
  assert.equal(artifact.operationsLedgerTraceMarkerResultCount, 0);
  assert.equal(artifact.operationsLedgerRuntimeLogMetadataQueryPassed, true);
  assert.equal(artifact.operationsLedgerRuntimeLogMetadataEntryCount, 5);
  assert.equal(artifact.operationsLedgerRuntimeTelemetryLiveProofPassed, false);
  assert.equal(
    artifact.sourceFiles.includes(
      'artifacts/architecture/phase-12l-runtime-observability-proof.json',
    ),
    true,
  );
  assert.equal(
    artifact.validationCommands.includes(
      'node --test tools/architecture/check-phase-12l-runtime-observability-proof.test.mjs',
    ),
    true,
  );
  assert.equal(artifact.phase12MArtifactAvailable, true);
  assert.equal(artifact.phase12ZArtifactAvailable, true);
  assert.equal(artifact.finalGateUpdated, false);
  assert.equal(artifact.runtimeConfigControllerRuntimeHealthEvidence, true);
  assert.equal(artifact.deviceIdentityRuntimeDeploymentEvidence, true);
  assert.equal(artifact.deviceIdentityTcpHealthProbeStatus, 'not-counted-raw-frame-timeout');
  assert.equal(artifact.fullRuntimeObservabilityComplete, false);
  assert.equal(artifact.observabilityAlertsRuntimeComplete, false);
  assert.equal(artifact.productionReady, false);
  assert.equal(artifact.serviceRequirements.length, 10);
});

test('checker rejects fake completion and unsafe telemetry drift', () => {
  for (const [field, value] of [
    ['productionReady', true],
    ['statusClass', 'runtime-endpoint-proof-partial'],
    ['runtimeEndpointProofStatus', 'complete'],
    ['liveProofPassed', true],
    ['fullRuntimeObservabilityComplete', true],
    ['observabilityAlertsRuntimeComplete', true],
    ['rawTenantPayloadLoggingAllowed', true],
    ['credentialLoggingAllowed', true],
    ['browserTokenLoggingAllowed', true],
    ['storageStateLoggingAllowed', true],
    ['liveMutationPerformed', true],
    ['phase12MArtifactAvailable', false],
    ['phase12ZArtifactAvailable', false],
    ['finalGateUpdated', true],
    ['secretValuesPrinted', true],
    ['tokensPrinted', true],
    ['rawLogsCommitted', true],
    ['operationsLedgerRuntimeEndpointLiveProofPassed', false],
    ['operationsLedgerRuntimeMetricsEndpointProofPassed', false],
    ['operationsLedgerMetricsBackendScrapeProofPassed', false],
    ['operationsLedgerAlertRulePresenceLiveProofPassed', false],
    ['operationsLedgerAlertEvaluationProofPassed', false],
    ['operationsLedgerTraceQueryAttempted', false],
    ['operationsLedgerTraceMarkerResultCount', 1],
    ['operationsLedgerRuntimeLogMetadataQueryPassed', false],
    ['operationsLedgerRuntimeLogMetadataEntryCount', 0],
  ]) {
    expectFailure((fixture) => {
      const artifact = JSON.parse(readFileSync(fixture.artifact, 'utf8'));
      artifact[field] = value;
      writeFileSync(fixture.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
    }, field);
  }
});

test('checker rejects service status drift and missing source export', () => {
  expectFailure((fixture) => {
    const artifact = JSON.parse(readFileSync(fixture.artifact, 'utf8'));
    artifact.serviceRequirements.find(
      (entry) => entry.service === 'device-identity-service',
    ).runtimeStatus = 'live-evidence';
    writeFileSync(fixture.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
  }, 'device-identity-service.runtimeStatus');

  expectFailure((fixture) => {
    const artifact = JSON.parse(readFileSync(fixture.artifact, 'utf8'));
    artifact.serviceRequirements.find((entry) => entry.service === 'alerts-service').runtimeStatus =
      'live-evidence';
    writeFileSync(fixture.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
  }, 'alerts-service.runtimeStatus');

  expectFailure((fixture) => {
    const artifact = JSON.parse(readFileSync(fixture.artifact, 'utf8'));
    artifact.serviceRequirements.find(
      (entry) => entry.service === 'operations-ledger-service',
    ).podMonitoringLiveResourceCount = 0;
    writeFileSync(fixture.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
  }, 'operations-ledger-service.podMonitoringLiveResourceCount');

  expectFailure((fixture) => {
    const artifact = JSON.parse(readFileSync(fixture.artifact, 'utf8'));
    artifact.serviceRequirements.find(
      (entry) => entry.service === 'operations-ledger-service',
    ).rulesLiveResourceCount = 0;
    writeFileSync(fixture.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
  }, 'operations-ledger-service.rulesLiveResourceCount');

  expectFailure((fixture) => {
    writeFileSync(
      fixture.index,
      readFileSync(fixture.index, 'utf8').replace("export * from './observability-boundary';", ''),
    );
  }, 'observability-boundary');
});

test('checker rejects runtime proof drift', () => {
  for (const [path, value] of [
    ['runtimeProofAdvancedBeyondCatalog', false],
    ['operationsLedger.managedPrometheusBackendScrape.proofPassed', false],
    ['operationsLedger.alertEvaluation.proofPassed', false],
    ['operationsLedger.traceExport.proofPassed', true],
    ['operationsLedger.traceExport.attempted', false],
    ['operationsLedger.traceExport.resultCount', 1],
    ['operationsLedger.runtimeLogs.proofPassed', true],
    ['operationsLedger.runtimeLogs.attempted', false],
    ['operationsLedger.runtimeLogs.metadataQueryPassed', false],
    ['tenantSafeEvidence.noRawLogsCommitted', false],
  ]) {
    expectFailure(
      (fixture) => {
        const runtimeProof = JSON.parse(readFileSync(fixture.runtimeProof, 'utf8'));
        const parts = path.split('.');
        let target = runtimeProof;
        for (const part of parts.slice(0, -1)) target = target[part];
        target[parts.at(-1)] = value;
        writeFileSync(fixture.runtimeProof, `${JSON.stringify(runtimeProof, null, 2)}\n`);
      },
      `runtimeProof.${path.replaceAll('.', '\\.')}`,
    );
  }
});

test('checker rejects missing operations-ledger Helm observability wiring', () => {
  const helmObservabilityText = readFileSync(helmObservabilityPath, 'utf8');
  assert.match(
    getKindDocument(helmObservabilityText, 'ServiceMonitor'),
    /selector:[\s\S]*app\.kubernetes\.io\/name: operations-ledger-service/,
    'optional Prometheus Operator ServiceMonitor must target the operations-ledger-service workload label',
  );

  expectFailure((fixture) => {
    writeFileSync(
      fixture.helmObservability,
      readFileSync(fixture.helmObservability, 'utf8').replace('kind: PodMonitoring', ''),
    );
  }, 'kind: PodMonitoring');

  expectFailure((fixture) => {
    writeFileSync(
      fixture.helmObservability,
      readFileSync(fixture.helmObservability, 'utf8').replace('kind: Rules', ''),
    );
  }, 'kind: Rules');

  expectFailure((fixture) => {
    const serviceMonitorOnly = readFileSync(fixture.helmObservability, 'utf8').replaceAll(
      'monitoring.googleapis.com/v1',
      'monitoring.coreos.com/v1',
    );
    writeFileSync(fixture.helmObservability, serviceMonitorOnly);
  }, 'monitoring.googleapis.com/v1');

  expectFailure((fixture) => {
    writeFileSync(
      fixture.helmValues,
      readFileSync(fixture.helmValues, 'utf8').replace(
        'runtimeContractPath: /observability/runtime-contract',
        '',
      ),
    );
  }, 'runtimeContractPath: /observability/runtime-contract');

  expectFailure((fixture) => {
    const source = readFileSync(fixture.helmObservability, 'utf8');
    const podMonitoringSource = getKindDocument(source, 'PodMonitoring');
    writeFileSync(
      fixture.helmObservability,
      source.replace(
        podMonitoringSource,
        podMonitoringSource.replace('port: http', 'port: http\n      scrapeTimeout: "10s"'),
      ),
    );
  }, 'scrapeTimeout');

  expectFailure((fixture) => {
    const source = readFileSync(fixture.helmObservability, 'utf8');
    const serviceMonitorSource = getKindDocument(source, 'ServiceMonitor');
    writeFileSync(
      fixture.helmObservability,
      source.replace(
        serviceMonitorSource,
        serviceMonitorSource.replace(
          /selector:[\s\S]*?app\.kubernetes\.io\/name: operations-ledger-service/,
          (selectorSource) =>
            selectorSource.replace(
              'app.kubernetes.io/name: operations-ledger-service',
              'app.kubernetes.io/name: operations-ledger',
            ),
        ),
      ),
    );
  }, 'app.kubernetes.io/name: operations-ledger-service');

  expectFailure((fixture) => {
    const source = readFileSync(fixture.helmObservability, 'utf8');
    const podMonitoringSource = getKindDocument(source, 'PodMonitoring');
    writeFileSync(
      fixture.helmObservability,
      source.replace(
        podMonitoringSource,
        podMonitoringSource.replace(
          /selector:[\s\S]*?app\.kubernetes\.io\/name: operations-ledger-service/,
          (selectorSource) =>
            selectorSource.replace(
              'app.kubernetes.io/name: operations-ledger-service',
              'app.kubernetes.io/name: operations-ledger',
            ),
        ),
      ),
    );
  }, 'app.kubernetes.io/name: operations-ledger-service');
});

test('checker rejects report gaps and secret-looking fragments', () => {
  expectFailure((fixture) => {
    writeFileSync(
      fixture.report,
      readFileSync(fixture.report, 'utf8').replaceAll(
        '`fullRuntimeObservabilityComplete=false`',
        '',
      ),
    );
  }, 'fullRuntimeObservabilityComplete=false');

  for (const fragment of [
    'mongodb://example',
    'redis://example',
    'nats://example',
    'password=secret',
    'Bearer token',
    'BEGIN PRIVATE KEY',
  ]) {
    expectFailure(
      (fixture) =>
        writeFileSync(fixture.report, `${readFileSync(fixture.report, 'utf8')}\n${fragment}\n`),
      'forbidden fragment',
    );
  }
});

test('checker requires synthetic external AI harness observability evidence fields', () => {
  expectFailure((fixture) => {
    const artifact = JSON.parse(readFileSync(fixture.artifact, 'utf8'));
    delete artifact.externalAiSyntheticHarnessObservabilityEvidenceRequired;
    writeFileSync(fixture.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
  }, 'externalAiSyntheticHarnessObservabilityEvidenceRequired');
});
