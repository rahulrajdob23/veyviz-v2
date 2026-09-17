import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = (path) => fs.readFileSync(path, 'utf8');

const requiredEnv = [
  ['SERVICE_CLIENT_CA_CERT_PATH', 'SERVICE_CLIENT_CA_CERT'],
  ['SERVICE_CLIENT_CA_KEY_PATH', 'SERVICE_CLIENT_CA_PRIVATE_KEY'],
  ['DEVICE_CA_CERT_PATH', 'DEVICE_CA_CERT'],
  ['DEVICE_CA_KEY_PATH', 'DEVICE_CA_PRIVATE_KEY'],
];

const requiredSecrets = [
  'topology-service-client-ca-cert',
  'topology-service-client-ca-private-key',
  'live-video-device-ca-cert',
  'live-video-device-ca-private-key',
];

const iamRuntimeTokenSuffix = 'iam-internal-service-token';

test('Device Identity uses the Terraform CAs trusted by the machine ingest edge', () => {
  for (const templatePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const documents = read(templatePath).split(/\r?\n---\r?\n/u);
    const deployment = documents.find(
      (document) =>
        /kind: Deployment/u.test(document) &&
        /name: device-identity-service(?:\r?\n|$)/u.test(document),
    );
    const secretProvider = documents.find(
      (document) =>
        /kind: SecretProviderClass/u.test(document) &&
        /name: device-identity-service-secret-manager-owner-v2(?:\r?\n|$)/u.test(document),
    );

    assert.ok(deployment, `${templatePath} must deploy Device Identity`);
    assert.ok(secretProvider, `${templatePath} must mount Device Identity secrets`);
    assert.match(
      deployment,
      /rollout\.veyviz\.com\/device-identity-nonce: '\{\{ \.Values\.deviceIdentity\.rolloutNonce \| default "" \}\}'/u,
    );
    for (const [envName, fileName] of requiredEnv) {
      assert.match(
        deployment,
        new RegExp(`name: ${envName}[\\s\\S]*?value: /run/secrets/veyviz/${fileName}`, 'u'),
      );
    }
    for (const secretName of requiredSecrets) {
      assert.match(secretProvider, new RegExp(`-${secretName}/versions/`, 'u'));
    }
  }
});

test('Terraform grants Device Identity access to both issuing CAs', () => {
  const tfvars = JSON.parse(
    read('deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json'),
  );
  for (const suffix of requiredSecrets) {
    const consumers = tfvars.secret_access_bindings[`vevyiz-tenants-premium-cell-${suffix}`] ?? [];
    assert.ok(
      consumers.includes('device-identity-service'),
      `${suffix} must be readable by device-identity-service`,
    );
  }
});

test('canonical Device Identity deployment declares both issuing CA paths', () => {
  const deployment = read('deploy/k8s/base/platform-core/device-identity/deployment.yaml');
  const secretProvider = read(
    'deploy/k8s/base/security/secret-delivery/secret-provider-class-placeholders.yaml',
  )
    .split(/\r?\n---\r?\n/u)
    .find(
      (document) =>
        /kind: SecretProviderClass/u.test(document) &&
        /name: device-identity-service-secret-manager-placeholder(?:\r?\n|$)/u.test(document),
    );
  assert.ok(secretProvider, 'canonical Device Identity SecretProviderClass must exist');
  for (const [envName, fileName] of requiredEnv) {
    assert.match(
      deployment,
      new RegExp(`name: ${envName}[\\s\\S]*?value: /run/secrets/veyviz/${fileName}`, 'u'),
    );
  }
  for (const secretName of requiredSecrets) {
    assert.match(secretProvider, new RegExp(`-${secretName}/versions/`, 'u'));
  }
});

test('Device Identity runtime authorization is wired through IAM in canonical and Helm sources', () => {
  const canonicalConfig = read('deploy/k8s/base/platform-core/device-identity/configmap.yaml');
  const canonicalDeployment = read('deploy/k8s/base/platform-core/device-identity/deployment.yaml');
  const canonicalSecretProvider = read(
    'deploy/k8s/base/security/secret-delivery/secret-provider-class-placeholders.yaml',
  )
    .split(/\r?\n---\r?\n/u)
    .find(
      (document) =>
        /kind: SecretProviderClass/u.test(document) &&
        /name: device-identity-service-secret-manager-placeholder(?:\r?\n|$)/u.test(document),
    );

  assert.match(canonicalConfig, /IAM_SERVICE_HOST: iam-service/u);
  assert.match(canonicalConfig, /IAM_SERVICE_PORT: '7013'/u);
  assert.match(canonicalDeployment, /name: IAM_INTERNAL_SERVICE_TOKEN_FILE/u);
  assert.match(canonicalDeployment, /run\/secrets\/veyviz\/IAM_INTERNAL_SERVICE_TOKEN/u);
  assert.match(canonicalSecretProvider, /-iam-internal-service-token\/versions\//u);

  for (const templatePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const documents = read(templatePath).split(/\r?\n---\r?\n/u);
    const config = documents.find(
      (document) =>
        /kind: ConfigMap/u.test(document) &&
        /name: device-identity-config(?:\r?\n|$)/u.test(document),
    );
    const deployment = documents.find(
      (document) =>
        /kind: Deployment/u.test(document) &&
        /name: device-identity-service(?:\r?\n|$)/u.test(document),
    );
    const secretProvider = documents.find(
      (document) =>
        /kind: SecretProviderClass/u.test(document) &&
        /name: device-identity-service-secret-manager-owner-v2(?:\r?\n|$)/u.test(document),
    );

    assert.match(config, /IAM_SERVICE_HOST: iam-service/u);
    assert.match(config, /IAM_SERVICE_PORT: '7013'/u);
    assert.match(deployment, /name: IAM_INTERNAL_SERVICE_TOKEN_FILE/u);
    assert.match(deployment, /run\/secrets\/veyviz\/IAM_INTERNAL_SERVICE_TOKEN/u);
    assert.match(secretProvider, /-iam-internal-service-token\/versions\//u);
  }
});

test('Terraform grants Device Identity least-privilege access to the IAM runtime token', () => {
  for (const profilePath of [
    'deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json',
    'deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json',
  ]) {
    const profile = JSON.parse(read(profilePath));
    const secretName = Object.keys(profile.secret_access_bindings).find((name) =>
      name.endsWith(iamRuntimeTokenSuffix),
    );
    assert.ok(secretName, `${profilePath} must manage the IAM internal token`);
    assert.ok(
      profile.secret_access_bindings[secretName].includes('device-identity-service'),
      `${profilePath} must let Device Identity reconcile enrolled-device IAM authority`,
    );
  }
});

test('API Gateway runtime derives the strict mTLS ingest host from the cell values', () => {
  for (const templatePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const config = read(templatePath)
      .split(/\r?\n---\r?\n/u)
      .find(
        (document) =>
          /kind: ConfigMap/u.test(document) &&
          /name: api-gateway-core-config(?:\r?\n|$)/u.test(document),
      );
    assert.ok(config, `${templatePath} must render api-gateway-core-config`);
    assert.match(
      config,
      /INGEST_API_BASE: \{\{ printf "https:\/\/%s\/ingest-api" \.Values\.tenant\.domains\.ingest \| quote \}\}/u,
    );
  }

  const stagingValues = read('deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml');
  assert.match(stagingValues, /^\s+ingest: ingest-staging\.veyviz\.com$/mu);
});

test('staging pins its machine ingest hostname', () => {
  const staging = read(
    'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml',
  );
  assert.match(staging, /^\s{4}ingest: ingest-staging\.veyviz\.com$/mu);
});
