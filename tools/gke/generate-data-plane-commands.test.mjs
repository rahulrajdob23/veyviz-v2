import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const generatorPath = path.join(repoRoot, 'tools', 'gke', 'generate-data-plane-commands.mjs');
const placeholderInputPath = path.join(repoRoot, 'examples', 'gke', 'operator-inputs.placeholder.yaml');

test('plan mode emits non-mutating data-plane command categories', () => {
  const result = runGenerator(placeholderInputPath, '--mode', 'plan');

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /PASS data-plane command generation/);
  assert.match(result.stdout, /mode: plan/);
  assert.match(result.stdout, /checked: \d+; skipped: \d+; blocked: 0/);
  assert.match(result.stdout, /This plan output is not authorization to execute/i);
  assert.match(result.stdout, /Cloud SQL PostgreSQL for Keycloak/);
  assert.match(result.stdout, /gcloud sql instances describe "<CLOUD_SQL_KEYCLOAK_INSTANCE>"/);
  assert.match(result.stdout, /Cloud SQL PostgreSQL for forensics/);
  assert.match(result.stdout, /gcloud sql instances describe "<CLOUD_SQL_FORENSICS_INSTANCE>"/);
  assert.match(result.stdout, /managed MongoDB provider\/URI placeholder/);
  assert.match(result.stdout, /Managed MongoDB provisioning is provider-specific/);
  assert.match(result.stdout, /managed Redis placeholder/);
  assert.match(result.stdout, /gcloud redis instances describe "<REDIS_INSTANCE>"/);
  assert.match(result.stdout, /GCS buckets, prefixes, and lifecycle placeholders/);
  assert.match(result.stdout, /gcloud storage buckets describe "gs:\/\/<GCS_ALERTS_BUCKET>"/);
  assert.match(result.stdout, /Secret Manager references for data-plane credentials/);
  assert.match(result.stdout, /gcloud secrets describe "<SECRET_NAME>"/);
  assert.match(result.stdout, /backup\/PITR prerequisites/);
  assert.match(result.stdout, /restore-test prerequisites/);
});

test('plan mode maps required service packs to data-plane dependencies', () => {
  const result = runGenerator(placeholderInputPath, '--mode', 'plan');

  assert.equal(result.status, 0, result.stderr);
  assertServicePack(result.stdout, 'platform-core', [
    'keycloak-postgres',
    'topology-mongodb',
    'topology-redis',
  ]);
  assertServicePack(result.stdout, 'alerts', ['alerts-mongodb', 'alerts-redis', 'alerts-gcs']);
  assertServicePack(result.stdout, 'external-ingest', ['no dedicated datastore']);
  assertServicePack(result.stdout, 'watchlist', [
    'watchlist-mongodb',
    'watchlist-redis',
    'watchlist-gcs',
  ]);
  assertServicePack(result.stdout, 'analytics/LNPR', ['analytics-mongodb', 'analytics-redis']);
  assertServicePack(result.stdout, 'recordings', ['recordings-mongodb', 'recordings-gcs']);
  assertServicePack(result.stdout, 'forensics', ['forensics-cloudsql-postgres']);
  assertServicePack(result.stdout, 'reports', ['reports-mongodb', 'reports-gcs']);
  assertServicePack(result.stdout, 'live-video/media', ['optional live-video Redis']);
  assertServicePack(result.stdout, 'runtime-config-controller', ['kubernetes-rbac-only']);
});

test('plan mode states durable authority and non-goal boundaries', () => {
  const result = runGenerator(placeholderInputPath, '--mode', 'plan');

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No data migration/i);
  assert.match(result.stdout, /Redis is transient\/cache\/stream only/i);
  assert.match(result.stdout, /Mongo\/Postgres\/GCS are durable authorities as per ADR-004/i);
  assert.match(result.stdout, /backup\/restore execution is separate/i);
  assert.match(result.stdout, /Redis snapshots are not a business-data restore strategy/i);
});

test('execute mode is refused in this lane', () => {
  const result = runGenerator(placeholderInputPath, '--mode', 'execute');

  assert.equal(result.status, 1);
  assert.match(result.stderr, /refuses --mode execute/);
});

test('explicit operator input YAML path is required', () => {
  const result = runGenerator('--mode', 'plan');

  assert.equal(result.status, 1);
  assert.match(result.stderr, /explicit operator input YAML path is required/);
});

test('plan output avoids live values, credential URIs, and direct mutation execution', () => {
  const result = runGenerator(placeholderInputPath, '--mode', 'plan');

  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /mongodb(?:\+srv)?:\/\//i);
  assert.doesNotMatch(result.stdout, /redis:\/\//i);
  assert.doesNotMatch(result.stdout, /postgres(?:ql)?:\/\//i);
  assert.doesNotMatch(result.stdout, /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.iam\.gserviceaccount\.com/);
  assert.doesNotMatch(result.stdout, /\bkubectl\s+apply\b/);
  assert.doesNotMatch(result.stdout, /\bterraform\s+(apply|destroy)\b/);
});

function assertServicePack(output, servicePack, dependencies) {
  assert.match(output, new RegExp(`### ${escapeRegExp(servicePack)}\\n`));
  for (const dependency of dependencies) {
    assert.match(output, new RegExp(escapeRegExp(dependency)));
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function runGenerator(...args) {
  return spawnSync(process.execPath, [generatorPath, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
}
