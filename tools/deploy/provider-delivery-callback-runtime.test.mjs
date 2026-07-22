import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import yaml from 'js-yaml';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const chartPath = path.join(repoRoot, 'deploy/helm/veyviz-hub');
const tfvarsPath = path.join(
  repoRoot,
  'deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json',
);
const terraformPath = path.join(repoRoot, 'deploy/terraform/modules/tenant-cell/main.tf');
const secretName = 'veyviz-product-premium-cell-provider-delivery-callback-hmac-key';
const secretSuffix = 'provider-delivery-callback-hmac-key';

function render(profile, enabled) {
  const result = childProcess.spawnSync(
    process.platform === 'win32' ? 'helm.exe' : 'helm',
    [
      'template',
      'veyviz-product',
      chartPath,
      '--namespace',
      'veyviz-product',
      '--set',
      `runtimeBundle.profile=${profile}`,
      '--set',
      'imagePolicy.requireDigestImages=false',
      '--set-string',
      `runtimePlaceholders.provider-delivery-callback-v1-enabled=${enabled}`,
    ],
    { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, shell: false },
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return yaml.loadAll(result.stdout).filter(Boolean);
}

function resource(documents, kind, name) {
  const matches = documents.filter(
    (document) => document.kind === kind && document.metadata?.name === name,
  );
  assert.equal(matches.length, 1, `${kind}/${name} must render exactly once`);
  return matches[0];
}

function envMap(deployment, containerName) {
  const container = deployment.spec.template.spec.containers.find(
    (candidate) => candidate.name === containerName,
  );
  assert.ok(container, `${containerName} must render`);
  return new Map((container.env ?? []).map((entry) => [entry.name, entry.value]));
}

test('callback key is generated once and readable only by Alerts and Reports', () => {
  const terraform = fs.readFileSync(terraformPath, 'utf8');
  const tfvars = JSON.parse(fs.readFileSync(tfvarsPath, 'utf8'));

  assert.match(terraform, /random_runtime_secret_names[\s\S]*provider-delivery-callback-hmac-key/);
  assert.doesNotMatch(
    terraform.match(/operator_owned_runtime_secret_names\s*=\s*toset\(\[[\s\S]*?\]\)/)?.[0] ?? '',
    /provider-delivery-callback-hmac-key/,
  );
  assert.equal(tfvars.secret_names.filter((name) => name === secretName).length, 1);
  assert.deepEqual(tfvars.secret_access_bindings[secretName], [
    'alerts-service',
    'reports-service',
  ]);
});

for (const profile of ['default', 'cost-cell']) {
  test(`${profile} callback wiring is explicit and fail-closed`, () => {
    const enabled = render(profile, 'true');
    const disabled = render(profile, 'false');

    for (const [service, prefix] of [
      ['alerts-service', 'ALERTS'],
      ['reports-service', 'REPORTS'],
    ]) {
      const config = resource(enabled, 'ConfigMap', `${service}-config`);
      assert.equal(config.data[`${prefix}_DELIVERY_CALLBACK_V1_ENABLED`], 'true');
      assert.equal(config.data[`${prefix}_DELIVERY_CALLBACK_V1_KEY_ID`], 'veyviz-provider-delivery-v1');
      assert.equal(config.data[`${prefix}_DELIVERY_CALLBACK_V1_MAX_SKEW_SECONDS`], '300');

      const enabledDeployment = resource(enabled, 'Deployment', service);
      const disabledDeployment = resource(disabled, 'Deployment', service);
      assert.equal(
        envMap(enabledDeployment, service).get(`${prefix}_DELIVERY_CALLBACK_V1_SECRET_FILE`),
        '/run/secrets/veyviz/PROVIDER_DELIVERY_CALLBACK_HMAC_KEY',
      );
      assert.equal(
        envMap(disabledDeployment, service).has(`${prefix}_DELIVERY_CALLBACK_V1_SECRET_FILE`),
        false,
      );

      const provider = resource(
        enabled,
        'SecretProviderClass',
        `${service}-secret-manager-placeholder`,
      );
      assert.match(provider.spec.parameters.secrets, new RegExp(secretSuffix));
      assert.match(provider.spec.parameters.secrets, /PROVIDER_DELIVERY_CALLBACK_HMAC_KEY/);
    }
  });
}
