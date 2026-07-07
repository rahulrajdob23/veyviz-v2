#!/usr/bin/env node
import { readFileSync } from 'node:fs';

const DEFAULT_MANIFEST_PATH = 'tools/security/tenant-data-plane-boundary-manifest.json';
const REQUIRED_SCHEMA_VERSION = 'veyviz.tenantDataPlaneBoundary.v1';
const REQUIRED_SURFACES = [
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
];

const REQUIRED_FIELDS = [
  'id',
  'owner',
  'tenantSource',
  'authentication',
  'authorization',
  'readScope',
  'writeScope',
  'fanoutScope',
];

const args = process.argv.slice(2);
const manifestPath = args[0] ?? DEFAULT_MANIFEST_PATH;

function fail(message) {
  return message;
}

function hasText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function validateSurface(surface, seenIds) {
  const errors = [];
  const surfaceId = hasText(surface?.id) ? surface.id : '<missing-id>';

  for (const field of REQUIRED_FIELDS) {
    if (!hasText(surface?.[field])) {
      errors.push(fail(`${surfaceId}: missing non-empty ${field}`));
    }
  }

  if (seenIds.has(surfaceId)) {
    errors.push(fail(`${surfaceId}: duplicate surface id`));
  }
  seenIds.add(surfaceId);

  if (!Array.isArray(surface?.downstreamServices) || surface.downstreamServices.length === 0) {
    errors.push(fail(`${surfaceId}: downstreamServices must list affected services`));
  }

  if (!Array.isArray(surface?.requiredTests) || surface.requiredTests.length < 2) {
    errors.push(fail(`${surfaceId}: requiredTests must include same and wrong tenant evidence`));
  } else {
    const joinedTests = surface.requiredTests.join('\n');
    if (!/same-tenant/i.test(joinedTests)) {
      errors.push(fail(`${surfaceId}: requiredTests must include a same-tenant proof`));
    }
    if (!/wrong-tenant|cross-tenant/i.test(joinedTests)) {
      errors.push(fail(`${surfaceId}: requiredTests must include a wrong/cross-tenant proof`));
    }
  }

  return errors;
}

function validateRedisPublisherSurface(surface) {
  const errors = [];
  const text = JSON.stringify(surface).toLowerCase();

  for (const required of ['tenant-prefixed', 'redis acl', 'redis-publisher-bridge']) {
    if (!text.includes(required)) {
      errors.push(fail(`redis-external-publisher: must document ${required}`));
    }
  }

  if (
    text.includes('vendors may xadd analytics:') ||
    text.includes('vendors may xadd img:stream')
  ) {
    errors.push(
      fail('redis-external-publisher: must not allow vendor writes to raw shared streams'),
    );
  }

  return errors;
}

function validateManifest(manifest) {
  const errors = [];

  if (manifest?.schemaVersion !== REQUIRED_SCHEMA_VERSION) {
    errors.push(
      fail(
        `schemaVersion must be ${REQUIRED_SCHEMA_VERSION}, got ${manifest?.schemaVersion ?? '<missing>'}`,
      ),
    );
  }

  if (!Array.isArray(manifest?.surfaces) || manifest.surfaces.length === 0) {
    errors.push(fail('surfaces must be a non-empty array'));
    return errors;
  }

  const seenIds = new Set();
  for (const surface of manifest.surfaces) {
    errors.push(...validateSurface(surface, seenIds));
  }

  for (const requiredSurface of REQUIRED_SURFACES) {
    if (!seenIds.has(requiredSurface)) {
      errors.push(fail(`missing required surface ${requiredSurface}`));
    }
  }

  const redisSurface = manifest.surfaces.find(
    (surface) => surface.id === 'redis-external-publisher',
  );
  if (redisSurface) {
    errors.push(...validateRedisPublisherSurface(redisSurface));
  }

  return errors;
}

let manifest;
try {
  manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
} catch (error) {
  console.error(`TENANT_DATA_PLANE_BOUNDARY_GATE FAIL`);
  console.error(`Unable to read ${manifestPath}: ${error.message}`);
  process.exit(1);
}

const errors = validateManifest(manifest);
if (errors.length > 0) {
  console.error('TENANT_DATA_PLANE_BOUNDARY_GATE FAIL');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log(`TENANT_DATA_PLANE_BOUNDARY_GATE PASS surfaces=${manifest.surfaces.length}`);
