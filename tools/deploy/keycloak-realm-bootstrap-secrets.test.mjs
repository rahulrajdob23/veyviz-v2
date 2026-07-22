import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import yaml from 'js-yaml';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const chartPath = path.join(repoRoot, 'deploy/helm/veyviz-hub');
const productionValuesPath = path.join(chartPath, 'veyviz-product-premium-shared-cost.yaml');
const terraformInputsPath = path.join(
  repoRoot,
  'deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json',
);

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
    if (probe.status === 0) return candidate;
  }
  throw new Error('helm binary not found; set HELM_BIN or install Helm');
}

function renderProductionBootstrap() {
  const result = childProcess.spawnSync(
    findHelm(),
    [
      'template',
      'veyviz-product',
      chartPath,
      '--namespace',
      'veyviz-product',
      '-f',
      productionValuesPath,
      '--show-only',
      'templates/keycloak-prod-bootstrap.yaml',
    ],
    { cwd: repoRoot, encoding: 'utf8', shell: false },
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return yaml.loadAll(result.stdout).filter((document) => document && typeof document === 'object');
}

function envByName(job) {
  const env = job?.spec?.template?.spec?.containers?.[0]?.env ?? [];
  return new Map(env.map((entry) => [entry.name, entry]));
}

test('Terraform generates two isolated Sparemate credentials and grants only its bootstrap identity', () => {
  const inputs = JSON.parse(fs.readFileSync(terraformInputsPath, 'utf8'));
  const credentials = inputs.keycloak_realm_bootstrap_credentials?.sparemate;
  assert.ok(credentials, 'Sparemate per-realm credential generation must be configured');
  assert.notEqual(credentials.admin_password_secret_name, credentials.viewer_password_secret_name);

  const expectedSecrets = [
    'veyviz-product-premium-cell-keycloak-bootstrap-sparemate-admin-password',
    'veyviz-product-premium-cell-keycloak-bootstrap-sparemate-viewer-password',
  ];
  assert.deepEqual(
    [credentials.admin_password_secret_name, credentials.viewer_password_secret_name],
    expectedSecrets,
  );
  for (const secretName of expectedSecrets) {
    assert.ok(inputs.secret_names.includes(secretName));
    assert.deepEqual(inputs.secret_access_bindings[secretName], ['keycloak-bootstrap-sparemate']);
  }

  assert.ok(inputs.workload_service_accounts.includes('keycloak-bootstrap-sparemate'));
  assert.ok(
    inputs.secret_access_bindings[
      'veyviz-product-premium-cell-api-internal-service-token'
    ].includes('keycloak-bootstrap-sparemate'),
  );
  assert.ok(
    inputs.secret_access_bindings[
      'veyviz-product-premium-cell-keycloak-mobile-native-direct-client-secret'
    ].includes('keycloak-bootstrap-sparemate'),
  );

  const moduleSource = fs.readFileSync(
    path.join(repoRoot, 'deploy/terraform/modules/tenant-cell/main.tf'),
    'utf8',
  );
  assert.match(moduleSource, /keycloak_realm_bootstrap_secret_names/);
  assert.match(
    moduleSource,
    /setunion\(toset\(\[[\s\S]*local\.keycloak_realm_bootstrap_secret_names\)/,
  );
  assert.match(moduleSource, /check "keycloak_realm_bootstrap_credentials_are_isolated"/);
  assert.match(moduleSource, /google_secret_manager_secret_version" "runtime"/);
});

test('Sparemate bootstrap job mounts only its own user credentials through dedicated CSI identity', () => {
  const values = yaml.load(fs.readFileSync(productionValuesPath, 'utf8')) ?? {};
  const sparemate = (values.tenantCatalog?.tenants ?? []).find(
    (tenant) => tenant.realm === 'sparemate',
  );
  assert.ok(sparemate);
  assert.equal(sparemate.keycloak?.adminUsername, 'sparemate-admin@veyviz.com');
  assert.equal(sparemate.keycloak?.viewerUsername, 'sparemate-viewer@veyviz.com');
  assert.equal(sparemate.keycloak?.workloadServiceAccount, 'keycloak-bootstrap-sparemate');

  const documents = renderProductionBootstrap();
  const serviceAccount = documents.find(
    (document) =>
      document.kind === 'ServiceAccount' &&
      document.metadata?.name === 'keycloak-bootstrap-sparemate',
  );
  assert.ok(serviceAccount);
  assert.match(
    serviceAccount.metadata.annotations?.['iam.gke.io/gcp-service-account'] ?? '',
    /@veyviz-product\.iam\.gserviceaccount\.com$/,
  );

  const provider = documents.find(
    (document) =>
      document.kind === 'SecretProviderClass' &&
      document.metadata?.name === 'keycloak-bootstrap-sparemate-credentials',
  );
  assert.ok(provider);
  const mountedSecrets = provider.spec?.parameters?.secrets ?? '';
  assert.match(mountedSecrets, /keycloak-bootstrap-sparemate-admin-password/);
  assert.match(mountedSecrets, /keycloak-bootstrap-sparemate-viewer-password/);
  assert.match(mountedSecrets, /api-internal-service-token/);
  assert.match(mountedSecrets, /keycloak-mobile-native-direct-client-secret/);
  assert.doesNotMatch(
    mountedSecrets,
    /keycloak-bootstrap-(?:admin|viewer|lnpr-denied)-password\/versions/,
  );
  assert.equal((mountedSecrets.match(/resourceName:/g) ?? []).length, 4);

  const job = documents.find(
    (document) =>
      document.kind === 'Job' && document.metadata?.name === 'keycloak-prod-bootstrap-sparemate',
  );
  assert.ok(job);
  assert.equal(job.spec.template.spec.serviceAccountName, 'keycloak-bootstrap-sparemate');
  const env = envByName(job);
  assert.equal(env.get('KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME')?.value, 'sparemate-admin@veyviz.com');
  assert.equal(env.get('KEYCLOAK_BOOTSTRAP_VIEWER_USERNAME')?.value, 'sparemate-viewer@veyviz.com');
  assert.equal(
    env.get('KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD_FILE')?.value,
    '/run/secrets/veyviz/KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD',
  );
  assert.equal(
    env.get('KEYCLOAK_BOOTSTRAP_VIEWER_PASSWORD_FILE')?.value,
    '/run/secrets/veyviz/KEYCLOAK_BOOTSTRAP_VIEWER_PASSWORD',
  );
  assert.equal(env.has('KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD'), false);
  assert.equal(env.has('KEYCLOAK_BOOTSTRAP_VIEWER_PASSWORD'), false);
  assert.equal(env.has('KEYCLOAK_BOOTSTRAP_LNPR_DENIED_PASSWORD'), false);
  assert.equal(
    job.spec.template.spec.volumes.find((volume) => volume.name === 'secret-manager-csi')?.csi
      ?.volumeAttributes?.secretProviderClass,
    'keycloak-bootstrap-sparemate-credentials',
  );
});

test('existing extra realms retain the legacy bootstrap path', () => {
  const documents = renderProductionBootstrap();
  const job = documents.find(
    (document) =>
      document.kind === 'Job' &&
      document.metadata?.name === 'keycloak-prod-bootstrap-bhive-workspace',
  );
  assert.ok(job);
  assert.equal(job.spec.template.spec.serviceAccountName, 'api-gateway-core');
  const env = envByName(job);
  assert.equal(
    env.get('KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD')?.valueFrom?.secretKeyRef?.key,
    'KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD',
  );
  assert.equal(
    env.get('KEYCLOAK_BOOTSTRAP_VIEWER_PASSWORD')?.valueFrom?.secretKeyRef?.key,
    'KEYCLOAK_BOOTSTRAP_VIEWER_PASSWORD',
  );
  assert.equal(env.has('KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD_FILE'), false);
});
