import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const script = 'tools/security/check-tenant-data-plane-boundary.mjs';
const manifestPath = 'tools/security/tenant-data-plane-boundary-manifest.json';

test('tenant data-plane boundary gate passes the committed manifest', () => {
  const result = spawnSync(process.execPath, [script], {
    cwd: process.cwd(),
    encoding: 'utf8',
  });

  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /TENANT_DATA_PLANE_BOUNDARY_GATE PASS/);
});

test('tenant data-plane manifest covers required production surfaces', () => {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const surfaceIds = new Set(manifest.surfaces.map((surface) => surface.id));

  for (const required of [
    'browser-api-crud',
    'service-client-mtls-ingest',
    'device-connector-mtls-ingest',
    'mqtt-heartbeat-state-control',
    'mediamtx-publish-read-auth',
    'redis-external-publisher',
    'webhook-callback-delivery',
    'outbox-saga-cqrs-workers',
    'mongo-postgres-gcs-persistence',
    'reports-notifications-legal-policy-forensics-ledger-lpr',
    'runtime-config-controller',
  ]) {
    assert.ok(surfaceIds.has(required), `missing surface ${required}`);
  }
});

test('each tenant data-plane surface declares enforceable isolation evidence', () => {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

  for (const surface of manifest.surfaces) {
    assert.ok(surface.id, 'surface id is required');
    assert.ok(surface.tenantSource, `${surface.id} tenantSource is required`);
    assert.ok(surface.authentication, `${surface.id} authentication is required`);
    assert.ok(surface.authorization, `${surface.id} authorization is required`);
    assert.ok(surface.readScope, `${surface.id} readScope is required`);
    assert.ok(surface.writeScope, `${surface.id} writeScope is required`);
    assert.ok(surface.fanoutScope, `${surface.id} fanoutScope is required`);
    assert.ok(Array.isArray(surface.downstreamServices), `${surface.id} downstreamServices array`);
    assert.ok(Array.isArray(surface.requiredTests), `${surface.id} requiredTests array`);
    assert.ok(surface.requiredTests.length >= 2, `${surface.id} must have same/wrong tenant tests`);
    assert.ok(
      surface.requiredTests.some((entry) => /same-tenant/i.test(entry)),
      `${surface.id} must name same-tenant proof`,
    );
    assert.ok(
      surface.requiredTests.some((entry) => /wrong-tenant|cross-tenant/i.test(entry)),
      `${surface.id} must name wrong/cross-tenant proof`,
    );
  }
});
