import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-9g-r2-authenticated-gateway-rpc-soak.mjs';
const artifactPath = 'artifacts/architecture/phase-9g-r2-authenticated-gateway-rpc-soak.json';
const reportPath = 'docs/architecture/phase-9g-r2-authenticated-gateway-rpc-soak.md';
const specPath = 'apps/web/tests/e2e/product-readiness/gateway-alert-types-rpc-soak.spec.ts';

test('Phase 9G-R2 files exist', () => {
  for (const path of [checkerPath, artifactPath, reportPath, specPath]) {
    assert.equal(existsSync(path), true, `${path} must exist`);
  }
});

test('checker passes current Phase 9G-R2 evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 9G-R2 authenticated gateway RPC soak check passed/);
});

test('artifact records legal acceptance and read-only gateway pass', () => {
  const artifact = JSON.parse(readFileSync(artifactPath, 'utf8'));
  assert.equal(artifact.phase, '9G-R2');
  assert.equal(artifact.authenticatedReadOnlyRouteStatus, 'pass');
  assert.deepEqual(artifact.statusCodes, [200]);
  assert.equal(artifact.legalPreconditionCount, 0);
  assert.equal(artifact.tenantALegalAcceptanceSatisfied, true);
  assert.equal(artifact.tenantBLegalAcceptanceSatisfied, true);
  assert.equal(artifact.secretSafeBrowserFetchHarness, true);
  assert.equal(artifact.sessionEndpointLandingUsed, true);
  assert.equal(artifact.writeMethodsUsed, false);
  assert.equal(artifact.productionReady, false);
});

test('gateway soak spec satisfies legal acceptance through real product API path', () => {
  const source = readFileSync(specPath, 'utf8');
  assert.match(source, /\/web-api\/legal\/me/);
  assert.match(source, /\/web-api\/legal\/accept/);
  assert.match(source, /\/web-api\/alert-types/);
  assert.match(source, /\/api\/auth\/session/);
  assert.match(source, /page\.evaluate/);
  assert.match(source, /credentials: 'include'/);
  assert.doesNotMatch(source, /context\(\)\.request\.fetch/);
  assert.match(source, /GATEWAY_ALERT_TYPES_SOAK_ROUNDS \?\? '60'/);
  assert.match(source, /E2E_TENANT_A_USERNAME/);
  assert.match(source, /E2E_TENANT_B_USERNAME/);
});
