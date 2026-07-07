#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12i-admin-secret-delivery-source.mjs';
const artifactPath = 'artifacts/architecture/phase-12i-ai-service-client-mtls-validation.json';

test('admin secret-delivery checker files exist', () => {
  assert.equal(existsSync(checkerPath), true);
  assert.equal(existsSync(artifactPath), true);
});

test('admin secret-delivery checker prevents false SecretSync readiness', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /durable-source-ready/);
});

test('artifact records source-ready verifier while runtime stays blocked', () => {
  const artifact = JSON.parse(readFileSync(artifactPath, 'utf8'));

  assert.equal(artifact.qaAdminSecretDeliverySourceStatus, 'durable-source-ready');
  assert.equal(artifact.qaAdminSecretDeliveryRuntimeStatus, 'blocked');
  assert.equal(artifact.qaAdminSecretSyncSourceStatus, 'durable-source-ready');
  assert.equal(
    artifact.qaAdminSecretDeliveryVerifier,
    'tools/architecture/check-phase-12i-admin-secret-delivery-source.mjs',
  );
  assert.equal(artifact.qaAdminSecretDeliveryFalseReadinessPrevented, true);
  assert.equal(artifact.qaExternalSecretsCrdPresent, false);
  assert.equal(artifact.qaSecretProviderClassCrdPresent, true);
  assert.equal(artifact.qaSecretSyncCrdPresent, true);
  assert.equal(artifact.terraformProviderSecretSyncNativeFieldPresent, false);
  assert.equal(artifact.qaRenderedKeycloakExternalSecretPresent, false);
  assert.equal(artifact.qaRenderedKeycloakSecretProviderClassPresent, true);
  assert.equal(artifact.qaRenderedKeycloakSecretSyncPresent, true);
  assert.equal(artifact.qaRenderedServiceClientCaSecretProviderClassPresent, true);
  assert.equal(artifact.keycloakAdminConsoleProofReadiness, 'blocked');
  assert.equal(artifact.productionReady, false);
});
