#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const generator = 'tools/architecture/generate-phase-12n-terraform-import-inventory.mjs';
const tfvars = 'deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json';

function runWithFixture(discovery) {
  const dir = join(tmpdir(), `phase-12n-import-${process.pid}-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  const discoveryPath = join(dir, 'discovery.json');
  const outputPath = join(dir, 'inventory.json');
  writeFileSync(discoveryPath, `${JSON.stringify(discovery, null, 2)}\n`);

  const result = spawnSync(
    process.execPath,
    [generator, '--tfvars', tfvars, '--discovery-file', discoveryPath, '--output', outputPath],
    { encoding: 'utf8' },
  );

  const output = result.status === 0 ? JSON.parse(readFileSync(outputPath, 'utf8')) : null;
  rmSync(dir, { recursive: true, force: true });
  return { result, output };
}

test('generator maps discoverable live QA foundation and tenant resources to Terraform addresses', () => {
  const { result, output } = runWithFixture({
    enabledServices: ['compute.googleapis.com', 'container.googleapis.com'],
    networks: ['veyviz-qa-vpc'],
    subnetworks: ['veyviz-qa-asia-south1'],
    routers: ['veyviz-qa-gke-asia-south1-nat-router'],
    routerNats: ['veyviz-qa-gke-asia-south1-nat'],
    globalAddresses: ['veyviz-qa-gke-asia-south1-private-services'],
    serviceNetworkingConnections: [
      'projects/veyviz-qa/global/networks/veyviz-qa-vpc:servicenetworking.googleapis.com',
    ],
    artifactRepositories: ['asia-south1/veyviz-qa'],
    serviceAccounts: [
      'projects/veyviz-qa/serviceAccounts/veyviz-web-ca84d1@veyviz-qa.iam.gserviceaccount.com',
      'projects/veyviz-qa/serviceAccounts/veyviz-keycloak-d1081e@veyviz-qa.iam.gserviceaccount.com',
      'projects/veyviz-qa/serviceAccounts/veyviz-veyviz-qa-gke-asia@veyviz-qa.iam.gserviceaccount.com',
    ],
    projectIamMembers: [
      'veyviz-qa roles/cloudsql.client serviceAccount:veyviz-keycloak-d1081e@veyviz-qa.iam.gserviceaccount.com',
    ],
    serviceAccountIamMembers: [
      'projects/veyviz-qa/serviceAccounts/veyviz-web-ca84d1@veyviz-qa.iam.gserviceaccount.com roles/iam.workloadIdentityUser serviceAccount:veyviz-qa.svc.id.goog[veyviz-qa/web]',
    ],
    secrets: [
      'projects/veyviz-qa/secrets/veyviz-qa-premium-cell-web-nextauth-secret',
      'projects/veyviz-qa/secrets/veyviz-qa-premium-cell-keycloak-db-password',
    ],
    secretIamMembers: [
      'projects/veyviz-qa/secrets/veyviz-qa-premium-cell-web-nextauth-secret roles/secretmanager.secretAccessor serviceAccount:veyviz-web-ca84d1@veyviz-qa.iam.gserviceaccount.com',
    ],
    buckets: ['veyviz-qa-alerts'],
    regionalAddresses: ['asia-south1/veyviz-veyviz-qa-turn-ip'],
    redisInstances: ['asia-south1/veyviz-veyviz-qa-redis-main'],
    sqlInstances: ['veyviz-veyviz-qa-keycloak-pg'],
    sqlDatabases: ['veyviz-veyviz-qa-keycloak-pg/keycloak'],
    sqlUsers: ['veyviz-veyviz-qa-keycloak-pg/keycloak'],
    clusters: ['asia-south1/veyviz-qa-gke-asia-south1'],
    nodePools: ['asia-south1/veyviz-qa-gke-asia-south1/app-n4-a'],
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(output.projectId, 'veyviz-qa');
  assert.equal(output.discovery.source, 'fixture');
  assert.deepEqual(output.discovery.errors, []);
  assert.equal(output.backend.bucket, 'veyviz-tfstate-veyviz-qa');
  assert.equal(output.backend.prefix, 'preonboarding/premium-cell');
  assert.equal(output.safeToApply, false);
  assert.equal(output.secretValuesPrinted, false);
  assert.equal(output.privateKeysPrinted, false);

  const addresses = new Set(output.imports.map((entry) => entry.address));
  const importsByAddress = new Map(output.imports.map((entry) => [entry.address, entry]));
  assert.equal(addresses.has('module.foundation[0].google_compute_network.this[0]'), true);
  assert.equal(
    addresses.has('module.foundation[0].google_container_node_pool.pool["app-n4-a"]'),
    true,
  );
  assert.equal(addresses.has('module.tenant_cell.google_service_account.workload["web"]'), true);
  assert.equal(
    addresses.has(
      'module.tenant_cell.google_secret_manager_secret.tenant["veyviz-qa-premium-cell-web-nextauth-secret"]',
    ),
    true,
  );
  assert.equal(addresses.has('module.tenant_cell.google_sql_database.keycloak[0]'), true);

  assert.equal(
    importsByAddress.get('module.foundation[0].google_compute_network.this[0]').importId,
    'projects/veyviz-qa/global/networks/veyviz-qa-vpc',
  );
  assert.equal(
    importsByAddress.get('module.foundation[0].google_compute_subnetwork.gke[0]').importId,
    'projects/veyviz-qa/regions/asia-south1/subnetworks/veyviz-qa-asia-south1',
  );
  assert.equal(
    importsByAddress.get('module.foundation[0].google_compute_router.nat[0]').importId,
    'projects/veyviz-qa/regions/asia-south1/routers/veyviz-qa-gke-asia-south1-nat-router',
  );
  assert.equal(
    importsByAddress.get('module.foundation[0].google_compute_router_nat.nat[0]').importId,
    'veyviz-qa/asia-south1/veyviz-qa-gke-asia-south1-nat-router/veyviz-qa-gke-asia-south1-nat',
  );
  assert.equal(
    importsByAddress.get(
      'module.foundation[0].google_compute_global_address.private_service_access[0]',
    ).importId,
    'projects/veyviz-qa/global/addresses/veyviz-qa-gke-asia-south1-private-services',
  );
  assert.equal(
    importsByAddress.get('module.tenant_cell.google_storage_bucket.tenant["veyviz-qa-alerts"]')
      .importId,
    'veyviz-qa-alerts',
    'google_storage_bucket imports by provider-native bucket name',
  );
  assert.equal(
    importsByAddress.get('module.tenant_cell.google_sql_database_instance.keycloak[0]').importId,
    'projects/veyviz-qa/instances/veyviz-veyviz-qa-keycloak-pg',
  );
  assert.equal(
    importsByAddress.get('module.tenant_cell.google_sql_user.keycloak[0]').importId,
    'projects/veyviz-qa/instances/veyviz-veyviz-qa-keycloak-pg/users/keycloak',
  );

  assert.ok(
    output.imports.every((entry) => entry.command.startsWith('terraform import ')),
    'all mapped resources should include a safe import command',
  );
  assert.ok(
    output.blockers.some((blocker) => blocker.includes('google_secret_manager_secret_version')),
    'secret versions must stay blocked instead of printing secret data',
  );

  const serialized = JSON.stringify(output);
  assert.doesNotMatch(
    serialized,
    /BEGIN PRIVATE KEY|password=|token=|Bearer |Cookie:|secret_data/i,
  );
});

test('generator reports precise blockers when live resources are not discoverable', () => {
  const { result, output } = runWithFixture({
    enabledServices: [],
    networks: [],
    subnetworks: [],
    routers: [],
    routerNats: [],
    globalAddresses: [],
    serviceNetworkingConnections: [],
    artifactRepositories: [],
    serviceAccounts: [],
    projectIamMembers: [],
    serviceAccountIamMembers: [],
    secrets: [],
    secretIamMembers: [],
    buckets: [],
    regionalAddresses: [],
    redisInstances: [],
    sqlInstances: [],
    sqlDatabases: [],
    sqlUsers: [],
    clusters: [],
    nodePools: [],
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(output.imports.length, 0);
  assert.ok(output.blockers.length > 10);
  assert.ok(
    output.blockers.some((blocker) =>
      blocker.includes('module.foundation[0].google_compute_network.this[0]'),
    ),
  );
  assert.match(
    output.nextCommand,
    /node tools\/architecture\/generate-phase-12n-terraform-import-inventory\.mjs/,
  );
  assert.doesNotMatch(output.nextCommand, /apply/);
});
