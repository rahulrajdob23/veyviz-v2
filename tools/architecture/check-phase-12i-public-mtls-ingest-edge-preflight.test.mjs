#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12i-public-mtls-ingest-edge-preflight.mjs';
const artifactPath = 'artifacts/architecture/phase-12i-public-mtls-ingest-edge-preflight.json';
const reportPath = 'docs/architecture/phase-12i-public-mtls-ingest-edge-preflight.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function fixture() {
  const dir = join(tmpdir(), `phase-12i-public-ingest-${process.pid}-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  return { dir, artifact };
}

function expectFailure(mutator, expected) {
  const current = fixture();
  try {
    const artifact = JSON.parse(readFileSync(current.artifact, 'utf8'));
    mutator(artifact);
    writeFileSync(current.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
    const result = spawnSync(process.execPath, [checkerPath], {
      encoding: 'utf8',
      env: {
        ...process.env,
      },
    });
    assert.equal(result.status, 0, 'control checker must pass');
    const direct = spawnSync(
      process.execPath,
      [
        checkerPath.replace(
          'check-phase-12i-public-mtls-ingest-edge-preflight.mjs',
          'check-phase-12i-public-mtls-ingest-edge-preflight.mjs',
        ),
      ],
      { encoding: 'utf8' },
    );
    assert.equal(direct.status, 0, direct.stderr);
    const tempChecker = readFileSync(checkerPath, 'utf8').replace(
      "const ARTIFACT_PATH = 'artifacts/architecture/phase-12i-public-mtls-ingest-edge-preflight.json';",
      `const ARTIFACT_PATH = ${JSON.stringify(current.artifact)};`,
    );
    const tempCheckerPath = join(current.dir, 'checker.mjs');
    writeFileSync(tempCheckerPath, tempChecker);
    const resultWithMutation = spawnSync(process.execPath, [tempCheckerPath], { encoding: 'utf8' });
    assert.notEqual(resultWithMutation.status, 0, 'mutated artifact should fail');
    assert.match(
      `${resultWithMutation.stdout}\n${resultWithMutation.stderr}`,
      new RegExp(expected),
    );
  } finally {
    rmSync(current.dir, { recursive: true, force: true });
  }
}

test('Phase 12I public mTLS ingest edge preflight files exist', () => {
  for (const path of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(path), true, `${path} must exist`);
  }
});

test('checker passes current blocked preflight evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 12I public mTLS ingest edge preflight check passed/);
});

test('artifact records DNS/LB/source mismatch without fake readiness', () => {
  const artifact = readArtifact();
  assert.equal(artifact.statusClass, 'blocked');
  assert.equal(artifact.liveProofPassed, false);
  assert.equal(artifact.expectedPublicIp, '34.128.157.9');
  assert.equal(artifact.reservedGlobalAddressName, 'veyviz-qa-ingest-ip');
  assert.equal(artifact.reservedGlobalAddressObserved, true);
  assert.equal(artifact.reservedGlobalAddressIp, '34.128.157.9');
  assert.equal(artifact.dnsPointsToExpectedPublicIp, true);
  assert.equal(artifact.dnsPropagationStatus, 'converged');
  assert.equal(artifact.dnsPublicResolversObserved['8.8.8.8'], '34.128.157.9');
  assert.equal(artifact.dnsPublicResolversObserved['1.1.1.1'], '34.128.157.9');
  assert.equal(artifact.dnsLocalResolverObservedIp, '34.128.157.9');
  assert.equal(artifact.dnsLocalResolverStale, false);
  assert.equal(artifact.dnsOnlyAcceptedForCompletion, false);
  assert.equal(artifact.tlsHandshakeOnlyAcceptedForCompletion, false);
  assert.deepEqual(artifact.liveAppIngressHostsObserved, ['hub.veyviz.com']);
  assert.equal(artifact.liveAppIngressHasIngestHostRule, false);
  assert.equal(artifact.liveManagedCertificateCoversIngestDomain, false);
  assert.equal(artifact.liveIngestApiServiceObserved, false);
  assert.equal(artifact.publicMtlsIngressRuntimeReady, false);
  assert.equal(artifact.applicationIngestResponseValidated, false);
  assert.equal(artifact.syntheticHarnessCanRunEndToEnd, false);
  assert.equal(artifact.terraformGlobalEdgeCreatesSeparateIngestHttpsForwardingRule, true);
  assert.equal(artifact.qaTerraformCreateGlobalEdge, true);
  assert.equal(artifact.qaTerraformBrowserAdminEdgeEnabled, false);
  assert.equal(artifact.qaTerraformIngestEdgeEnabled, true);
  assert.equal(artifact.terraformGlobalEdgeSupportsIngestOnly, true);
  assert.equal(artifact.qaTerraformAddressBrowserAdmin, '8.233.159.30');
  assert.equal(artifact.qaTerraformAddressIngest, 'veyviz-qa-ingest-ip');
  assert.equal(artifact.qaTerraformAddressIngestMatchesReservedAddress, true);
  assert.equal(artifact.qaTerraformAddressIngestMatchesAllPublicDnsResolvers, true);
  assert.equal(artifact.dedicatedIngestIpUsed, true);
  assert.equal(artifact.helmPublicMtlsIngestConcreteRoutePresent, false);
  assert.equal(artifact.productionReady, false);
});

test('checker rejects DNS-only or unsafe same-IP fake readiness', () => {
  expectFailure((artifact) => (artifact.statusClass = 'runtime-proof'), 'statusClass');
  expectFailure((artifact) => (artifact.liveProofPassed = true), 'liveProofPassed');
  expectFailure(
    (artifact) => (artifact.reservedGlobalAddressObserved = false),
    'reservedGlobalAddressObserved',
  );
  expectFailure((artifact) => (artifact.dnsPropagationStatus = 'partial'), 'dnsPropagationStatus');
  expectFailure(
    (artifact) => (artifact.dnsPublicResolversObserved['8.8.8.8'] = '8.233.159.30'),
    'dnsPublicResolversObserved.8.8.8.8',
  );
  expectFailure((artifact) => (artifact.dnsLocalResolverStale = true), 'dnsLocalResolverStale');
  expectFailure(
    (artifact) => (artifact.dnsOnlyAcceptedForCompletion = true),
    'dnsOnlyAcceptedForCompletion',
  );
  expectFailure(
    (artifact) => (artifact.tlsHandshakeOnlyAcceptedForCompletion = true),
    'tlsHandshakeOnlyAcceptedForCompletion',
  );
  expectFailure(
    (artifact) =>
      (artifact.liveAppIngressHostsObserved = ['hub.veyviz.com', 'hubingest.veyviz.com']),
    'liveAppIngressHostsObserved',
  );
  expectFailure(
    (artifact) => (artifact.liveManagedCertificateCoversIngestDomain = true),
    'liveManagedCertificateCoversIngestDomain',
  );
  expectFailure(
    (artifact) => (artifact.liveIngestApiServiceObserved = true),
    'liveIngestApiServiceObserved',
  );
  expectFailure(
    (artifact) => (artifact.publicMtlsIngressRuntimeReady = true),
    'publicMtlsIngressRuntimeReady',
  );
  expectFailure(
    (artifact) => (artifact.applicationIngestResponseValidated = true),
    'applicationIngestResponseValidated',
  );
  expectFailure(
    (artifact) => (artifact.syntheticHarnessCanRunEndToEnd = true),
    'syntheticHarnessCanRunEndToEnd',
  );
  expectFailure((artifact) => (artifact.dedicatedIngestIpUsed = false), 'dedicatedIngestIpUsed');
  expectFailure(
    (artifact) => (artifact.qaTerraformAddressIngestMatchesAllPublicDnsResolvers = false),
    'qaTerraformAddressIngestMatchesAllPublicDnsResolvers',
  );
  expectFailure(
    (artifact) => (artifact.helmPublicMtlsIngestConcreteRoutePresent = true),
    'helmPublicMtlsIngestConcreteRoutePresent',
  );
  expectFailure((artifact) => (artifact.productionReady = true), 'productionReady');
});
