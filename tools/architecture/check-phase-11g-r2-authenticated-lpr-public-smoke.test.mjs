import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-11g-r2-authenticated-lpr-public-smoke.mjs';
const artifactPath = 'artifacts/architecture/phase-11g-r2-authenticated-lpr-public-smoke.json';
const reportPath = 'docs/architecture/phase-11g-r2-authenticated-lpr-public-smoke.md';
const specPath = 'apps/web/tests/e2e/product-readiness/lpr-public-smoke.spec.ts';

test('Phase 11G-R2 files exist', () => {
  for (const path of [checkerPath, artifactPath, reportPath, specPath]) {
    assert.equal(existsSync(path), true, `${path} must exist`);
  }
});

test('checker passes current Phase 11G-R2 evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 11G-R2 authenticated LPR public smoke check passed/);
});

test('artifact records no current live LPR route smoke without writes', () => {
  const artifact = JSON.parse(readFileSync(artifactPath, 'utf8'));
  assert.equal(artifact.phase, '11G-R2');
  assert.equal(artifact.liveProofPassed, false);
  assert.equal(artifact.authenticatedLprPublicSmokeExecuted, false);
  assert.equal(artifact.routeSmokeStatus, 'not-run-no-deploy');
  assert.equal(artifact.lprTrafficSwitched, false);
  assert.equal(artifact.lprServiceTargetUsed, false);
  assert.equal(artifact.lprPrivateDbUsed, false);
  assert.equal(artifact.writeMethodsUsed, false);
  assert.equal(artifact.legalPreconditionObserved, false);
  assert.equal(artifact.secretSafeBrowserFetchHarness, true);
  assert.equal(artifact.sessionEndpointLandingUsed, true);
  assert.equal(artifact.routesPassed.length, 0);
  assert.equal(artifact.routesFailed.length, 0);
  assert.equal(artifact.productionReady, false);
});

test('LPR smoke spec satisfies legal acceptance before read-only route smoke', () => {
  const source = readFileSync(specPath, 'utf8');
  for (const fragment of [
    '/web-api/legal/me',
    '/web-api/legal/accept',
    '/api/auth/session',
    'page.evaluate',
    "credentials: 'include'",
    '/web-api/analytics/lpr-visit-summary',
    '/web-api/lpr/purposes',
    '/web-api/analytics/lnpr-stats',
    '/web-api/analytics/lpr-visit-sessions',
    '/web-api/lpr/vehicle-policies',
  ]) {
    assert.match(source, new RegExp(fragment.replaceAll('/', '\\/')));
  }
  assert.doesNotMatch(source, /context\(\)\.request\.fetch/);
});
