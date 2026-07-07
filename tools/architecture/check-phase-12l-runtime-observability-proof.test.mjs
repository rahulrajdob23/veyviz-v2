#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12l-runtime-observability-proof.mjs';
const proofScriptPath = 'tools/architecture/phase-12l-runtime-observability-proof.mjs';
const evidencePath = 'artifacts/architecture/phase-12l-runtime-observability-proof.json';
const reportPath = 'docs/architecture/phase-12l-observability-closure.md';

function createFixture() {
  const dir = join(tmpdir(), `phase-12l-runtime-${process.pid}-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  const evidence = join(dir, 'evidence.json');
  const report = join(dir, 'report.md');
  writeFileSync(evidence, readFileSync(evidencePath, 'utf8'));
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
  return { dir, evidence, report };
}

function runChecker(fixture) {
  return spawnSync(
    process.execPath,
    [checkerPath, '--evidence', fixture.evidence, '--report', fixture.report],
    { encoding: 'utf8' },
  );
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

test('runtime observability proof files exist', () => {
  assert.equal(existsSync(checkerPath), true, `${checkerPath} must exist`);
  assert.equal(existsSync(proofScriptPath), true, `${proofScriptPath} must exist`);
  assert.equal(existsSync(evidencePath), true, `${evidencePath} must exist`);
});

test('runtime proof script supports safe dry-run without raw logs or secret material', () => {
  const result = spawnSync(process.execPath, [proofScriptPath, '--dry-run'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const output = `${result.stdout}\n${result.stderr}`;
  assert.match(output, /Phase 12L runtime observability proof dry-run/);
  assert.match(output, /does not read or commit raw runtime logs/);
  assert.doesNotMatch(output, /Bearer |BEGIN PRIVATE KEY|password=|token=|mongodb:\/\/|redis:\/\//);
});

test('checker passes the current runtime observability proof evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 12L runtime observability proof check passed/);
});

test('evidence records runtime checks with backend scrape and alert evaluation proof', () => {
  const evidence = JSON.parse(readFileSync(evidencePath, 'utf8'));
  assert.equal(evidence.phase, '12L');
  assert.equal(evidence.statusClass, 'runtime-proof');
  assert.equal(evidence.runtimeProofAdvancedBeyondCatalog, true);
  assert.match(evidence.activeClusterContext, /veyviz-qa/);
  assert.equal(evidence.operationsLedger.runtimeContractEndpoint.proofPassed, true);
  assert.equal(evidence.operationsLedger.metricsSourceEndpoint.proofPassed, true);
  assert.equal(evidence.operationsLedger.podMonitoringResourcePresent, true);
  assert.equal(evidence.operationsLedger.rulesResourcePresent, true);
  assert.equal(evidence.operationsLedger.managedPrometheusBackendScrape.proofPassed, true);
  assert.deepEqual(evidence.operationsLedger.managedPrometheusBackendScrape.queryResultCounts, {
    operations_ledger_observability_contract_source_ready: 1,
    operations_ledger_observability_live_proof_passed: 1,
    operations_ledger_observability_tenant_safe_attributes_only: 1,
  });
  assert.equal(evidence.operationsLedger.alertEvaluation.proofPassed, true);
  assert.deepEqual(evidence.operationsLedger.alertEvaluation.expressionResultCounts, {
    OperationsLedgerRuntimeContractMissing: 0,
    OperationsLedgerReadyDeepHealthFailing: 0,
    OperationsLedgerPrivateDbPingLatencyHigh: 0,
  });
  assert.equal(evidence.operationsLedger.traceExport.attempted, true);
  assert.equal(evidence.operationsLedger.traceExport.proofPassed, true);
  assert.equal(evidence.operationsLedger.traceExport.runtimeMarkerEndpoint.attempted, true);
  assert.equal(evidence.operationsLedger.traceExport.runtimeMarkerEndpoint.proofPassed, true);
  assert.equal(
    evidence.operationsLedger.traceExport.runtimeMarkerEndpoint.traceBackendStatus,
    'accepted',
  );
  assert.equal(
    evidence.operationsLedger.traceExport.runtimeMarkerEndpoint.tenantSafeAttributesOnly,
    true,
  );
  assert.equal(
    evidence.operationsLedger.traceExport.runtimeMarkerEndpoint.rawTenantPayloadLoggingAllowed,
    false,
  );
  assert.equal(
    evidence.operationsLedger.traceExport.runtimeMarkerEndpoint.credentialLoggingAllowed,
    false,
  );
  assert.equal(evidence.operationsLedger.runtimeLogs.attempted, true);
  assert.equal(evidence.operationsLedger.runtimeLogs.proofPassed, true);
  assert.equal(evidence.operationsLedger.runtimeLogs.metadataQueryPassed, true);
  assert.equal(evidence.operationsLedger.runtimeLogs.metadataEntryCount, 5);
  assert.equal(evidence.tenantSafeEvidence.noRawLogsCommitted, true);
  assert.equal(evidence.tenantSafeEvidence.noTenantPayloadsCommitted, true);
  assert.equal(evidence.tenantSafeEvidence.noTokensOrSecretsPrinted, true);
  assert.equal(
    evidence.tenantSafeEvidence.allowlistedMarkers.includes('Cloud Trace marker count'),
    true,
  );
  assert.equal(
    evidence.tenantSafeEvidence.allowlistedMarkers.includes('Cloud Logging timestamp count'),
    true,
  );
  assert.ok(evidence.commandObservations.length >= 5);
  const traceObservation = evidence.commandObservations.find((observation) =>
    observation.command.includes('fetch trace marker endpoint'),
  );
  const marker = JSON.parse(traceObservation.stdoutMarker);
  assert.notEqual(marker.rawTenantPayloadLoggingAllowed, true);
  assert.notEqual(marker.credentialLoggingAllowed, true);
  assert.equal(marker.rawTenantPayloadLoggingBlocked, true);
  assert.equal(marker.credentialLoggingBlocked, true);
});

test('checker accepts equivalent QA kube contexts without hard-coding one context name', () => {
  const fixture = createFixture();
  try {
    const evidence = JSON.parse(readFileSync(fixture.evidence, 'utf8'));
    evidence.activeClusterContext = 'gke_custom-region_veyviz-qa-prod-candidate';
    writeFileSync(fixture.evidence, `${JSON.stringify(evidence, null, 2)}\n`);
    const result = runChecker(fixture);
    assert.equal(result.status, 0, result.stderr);
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('checker rejects ambiguous telemetry safety command markers', () => {
  expectFailure((fixture) => {
    const evidence = JSON.parse(readFileSync(fixture.evidence, 'utf8'));
    const traceObservation = evidence.commandObservations.find((observation) =>
      observation.command.includes('fetch trace marker endpoint'),
    );
    traceObservation.stdoutMarker =
      '{"rawTenantPayloadLoggingAllowed":true,"credentialLoggingAllowed":true}';
    writeFileSync(fixture.evidence, `${JSON.stringify(evidence, null, 2)}\n`);
  }, 'commandObservations must not report rawTenantPayloadLoggingAllowed=true');
});

test('checker rejects runtime proof evidence that does not identify the QA context', () => {
  expectFailure((fixture) => {
    const evidence = JSON.parse(readFileSync(fixture.evidence, 'utf8'));
    evidence.activeClusterContext = 'gke_other-project_asia-south1_other-cluster';
    writeFileSync(fixture.evidence, `${JSON.stringify(evidence, null, 2)}\n`);
  }, 'activeClusterContext');
});

test('checker rejects unsafe evidence and fake completion', () => {
  for (const [path, value] of [
    ['statusClass', 'blocked'],
    ['operationsLedger.managedPrometheusBackendScrape.proofPassed', false],
    ['operationsLedger.podMonitoringResourcePresent', false],
    ['operationsLedger.rulesResourcePresent', false],
    ['operationsLedger.alertEvaluation.proofPassed', false],
    ['operationsLedger.traceExport.attempted', false],
    ['operationsLedger.traceExport.proofPassed', false],
    ['operationsLedger.traceExport.runtimeMarkerEndpoint.proofPassed', false],
    ['operationsLedger.traceExport.runtimeMarkerEndpoint.traceBackendStatus', 'http-403'],
    ['operationsLedger.traceExport.runtimeMarkerEndpoint.tenantSafeAttributesOnly', false],
    ['operationsLedger.traceExport.runtimeMarkerEndpoint.rawTenantPayloadLoggingAllowed', true],
    ['operationsLedger.traceExport.runtimeMarkerEndpoint.credentialLoggingAllowed', true],
    ['operationsLedger.runtimeLogs.attempted', false],
    ['operationsLedger.runtimeLogs.proofPassed', false],
    ['operationsLedger.runtimeLogs.metadataQueryPassed', false],
    ['operationsLedger.runtimeLogs.metadataEntryCount', 0],
    ['tenantSafeEvidence.noRawLogsCommitted', false],
    ['tenantSafeEvidence.noTenantPayloadsCommitted', false],
    ['tenantSafeEvidence.noTokensOrSecretsPrinted', false],
  ]) {
    expectFailure(
      (fixture) => {
        const evidence = JSON.parse(readFileSync(fixture.evidence, 'utf8'));
        const parts = path.split('.');
        let target = evidence;
        for (const part of parts.slice(0, -1)) target = target[part];
        target[parts.at(-1)] = value;
        writeFileSync(fixture.evidence, `${JSON.stringify(evidence, null, 2)}\n`);
      },
      path.replaceAll('.', '\\.'),
    );
  }
});

test('checker rejects missing exact blockers and secret-looking fragments', () => {
  expectFailure((fixture) => {
    const evidence = JSON.parse(readFileSync(fixture.evidence, 'utf8'));
    evidence.exactBlockers = ['stale blocker'];
    writeFileSync(fixture.evidence, `${JSON.stringify(evidence, null, 2)}\n`);
  }, 'exactBlockers\\.length');

  for (const fragment of [
    'Bearer token',
    'password=secret',
    'mongodb://example',
    'redis://example',
  ]) {
    expectFailure((fixture) => {
      writeFileSync(fixture.evidence, `${readFileSync(fixture.evidence, 'utf8')}\n${fragment}\n`);
    }, 'forbidden fragment');
  }
});
