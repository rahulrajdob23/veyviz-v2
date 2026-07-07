import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import yaml from 'js-yaml';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const chartPath = path.join(repoRoot, 'deploy/helm/veyviz-hub');

function findHelm() {
  const candidates = [
    process.env.HELM_BIN,
    'helm',
    path.join(
      process.env.LOCALAPPDATA ?? '',
      'Microsoft',
      'WinGet',
      'Packages',
      'Helm.Helm_Microsoft.Winget.Source_8wekyb3d8bbwe',
      'windows-amd64',
      'helm.exe',
    ),
  ].filter(Boolean);

  for (const candidate of candidates) {
    const probe = childProcess.spawnSync(candidate, ['version', '--short'], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
    });
    if (probe.status === 0) {
      return candidate;
    }
  }

  throw new Error('helm binary not found; set HELM_BIN or install Helm');
}

function renderHelm(valueFiles) {
  const helm = findHelm();
  const helmArgs = ['template', 'veyviz-prod', chartPath];
  for (const valueFile of valueFiles) {
    helmArgs.push('-f', path.resolve(repoRoot, valueFile));
  }

  const result = childProcess.spawnSync(helm, helmArgs, {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return yaml.loadAll(result.stdout).filter((document) => document && typeof document === 'object');
}

function findDocument(documents, kind, name) {
  return documents.find((document) => document.kind === kind && document.metadata?.name === name);
}

function containersOf(deployment) {
  return deployment?.spec?.template?.spec?.containers ?? [];
}

test('managed data profile keeps Cloud SQL proxy and managed Redis/Postgres endpoints', () => {
  const documents = renderHelm([
    'deploy/helm/veyviz-hub/values-premium-cell.yaml',
    'deploy/helm/veyviz-hub/values-cost-cell.yaml',
  ]);

  const keycloak = findDocument(documents, 'Deployment', 'keycloak');
  const keycloakConfig = findDocument(documents, 'ConfigMap', 'keycloak-config');
  const topologyConfig = findDocument(documents, 'ConfigMap', 'topology-service-config');

  assert.ok(
    containersOf(keycloak).some((container) => container.name === 'cloud-sql-proxy'),
    'managed profile should keep Keycloak Cloud SQL proxy sidecar',
  );
  assert.equal(keycloakConfig?.data?.DB_ENDPOINT_HOST, '127.0.0.1');
  assert.equal(keycloakConfig?.data?.DB_ENDPOINT_PORT, '5432');
  assert.match(keycloakConfig?.data?.CLOUD_SQL_CONNECTION_NAME_REF ?? '', /:/);
  assert.equal(topologyConfig?.data?.REDIS_HOST, '10.193.92.92');
  assert.equal(topologyConfig?.data?.REDIS_PORT, '6379');
});

test('VM data profile disables Cloud SQL proxy and points Helm runtime at private VM endpoints', () => {
  const documents = renderHelm([
    'deploy/helm/veyviz-hub/values-premium-cell.yaml',
    'deploy/helm/veyviz-hub/values-cost-cell.yaml',
    'deploy/helm/veyviz-hub/values-data-vm.yaml',
  ]);

  const keycloak = findDocument(documents, 'Deployment', 'keycloak');
  const keycloakConfig = findDocument(documents, 'ConfigMap', 'keycloak-config');
  const forensicsConfig = findDocument(documents, 'ConfigMap', 'forensics-service-config');
  const topologyConfig = findDocument(documents, 'ConfigMap', 'topology-service-config');

  assert.ok(
    !containersOf(keycloak).some((container) => container.name === 'cloud-sql-proxy'),
    'VM data profile must not render Keycloak Cloud SQL proxy sidecar',
  );
  assert.equal(keycloakConfig?.data?.DB_ENDPOINT_HOST, '10.250.0.10');
  assert.equal(keycloakConfig?.data?.DB_ENDPOINT_PORT, '5432');
  assert.match(keycloakConfig?.data?.KC_DB_URL ?? '', /jdbc:postgresql:\/\/10\.250\.0\.10:5432\//);
  assert.equal(forensicsConfig?.data?.FORENSICS_DB_HOST, '10.250.0.10');
  assert.equal(forensicsConfig?.data?.FORENSICS_DB_PORT, '5432');
  assert.equal(topologyConfig?.data?.REDIS_HOST, '10.250.0.11');
  assert.equal(topologyConfig?.data?.REDIS_PORT, '6379');
});

test('Terraform data profiles distinguish managed resources from external VM endpoints', () => {
  const premiumTfvars = JSON.parse(
    fs.readFileSync(
      path.join(repoRoot, 'deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json'),
      'utf8',
    ),
  );
  const externalTfvars = JSON.parse(
    fs.readFileSync(
      path.join(repoRoot, 'deploy/config/tenants/veyviz-prod.external-vm-data.tfvars.json'),
      'utf8',
    ),
  );
  const moduleMain = fs.readFileSync(
    path.join(repoRoot, 'deploy/terraform/modules/tenant-cell/main.tf'),
    'utf8',
  );
  const moduleVariables = fs.readFileSync(
    path.join(repoRoot, 'deploy/terraform/modules/tenant-cell/variables.tf'),
    'utf8',
  );

  assert.equal(premiumTfvars.postgres_mode, 'tenant-dedicated');
  assert.equal(premiumTfvars.redis_mode, 'tenant-dedicated');
  assert.equal(externalTfvars.postgres_mode, 'external');
  assert.equal(externalTfvars.redis_mode, 'external');
  assert.deepEqual(externalTfvars.cloud_sql_client_service_accounts, []);
  assert.match(moduleMain, /sql_enabled\s*=\s*var\.postgres_mode\s*==\s*"tenant-dedicated"/);
  assert.match(moduleMain, /redis_enabled\s*=\s*var\.redis_mode\s*==\s*"tenant-dedicated"/);
  assert.match(moduleVariables, /"tenant-dedicated",\s*"shared",\s*"external"/);
});
