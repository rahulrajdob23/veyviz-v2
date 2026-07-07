#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-post-12z-cross-feature-acceptance.mjs';
const crossArtifactPath = 'artifacts/architecture/post-12z-cross-feature-acceptance.json';
const crossReportPath = 'docs/architecture/post-12z-cross-feature-acceptance.md';
const onboardingArtifactPath = 'artifacts/architecture/post-12z-client-onboarding-rehearsal.json';
const onboardingReportPath = 'docs/architecture/post-12z-client-onboarding-rehearsal.md';

test('post-12Z cross-feature and onboarding files exist', () => {
  for (const filePath of [
    checkerPath,
    crossArtifactPath,
    crossReportPath,
    onboardingArtifactPath,
    onboardingReportPath,
  ]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current post-12Z acceptance evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /post-12Z cross-feature acceptance check passed/);
});

test('cross-feature artifact covers all requested flows without unsafe evidence', () => {
  const artifact = JSON.parse(readFileSync(crossArtifactPath, 'utf8'));
  assert.equal(artifact.statusClass, 'post-12z-cross-feature-acceptance');
  assert.equal(artifact.overallStatus, 'pass');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.syntheticDataOnly, true);
  assert.equal(artifact.secretValuesPrinted, false);
  assert.equal(artifact.tokensPrinted, false);
  assert.equal(artifact.cookiesPrinted, false);
  assert.equal(artifact.rawPayloadsCommitted, false);
  assert.deepEqual(
    artifact.flows.map((flow) => flow.id),
    [
      'alerts-to-recordings-media',
      'analytics-to-dashboard',
      'lpr-to-analytics-dashboard-operations-ledger',
      'topology-to-cameras-zones-sites',
      'device-identity-to-runtime-config',
      'legal-audit-to-admin-governance',
    ],
  );
  assert.equal(artifact.blockers.length, 0);
});

test('onboarding rehearsal artifact covers tenant, RBAC, legal, topology, cert, product, isolation, and cleanup', () => {
  const artifact = JSON.parse(readFileSync(onboardingArtifactPath, 'utf8'));
  assert.equal(artifact.statusClass, 'post-12z-client-onboarding-rehearsal');
  assert.equal(artifact.overallStatus, 'pass');
  assert.equal(artifact.syntheticTenant.slug, 'post12z-synthetic-client');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.syntheticDataOnly, true);
  assert.deepEqual(
    artifact.rehearsalSteps.map((step) => step.id),
    [
      'synthetic-client-tenant',
      'admin-readonly-users',
      'rbac-scope',
      'legal-acceptance',
      'sample-site-camera-topology',
      'service-client-certificate',
      'product-surface-validation',
      'tenant-isolation-negative',
      'cleanup-or-mark-synthetic',
    ],
  );
  assert.equal(artifact.blockers.length, 0);
  assert.equal(artifact.cleanup.disposition, 'no-live-mutation-required');
});
