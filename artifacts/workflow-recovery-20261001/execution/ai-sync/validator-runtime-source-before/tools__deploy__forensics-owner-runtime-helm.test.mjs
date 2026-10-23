import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import yaml from 'js-yaml';

const bundleFiles = [
  'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
  'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
];

function documentNamed(source, kind, name) {
  return source
    .split(/\r?\n---\r?\n/)
    .find(
      (document) =>
        new RegExp(`kind: ${kind}(?:\\r?\\n)`).test(document) &&
        new RegExp(`(?:^|\\n)  name: ${name}(?:\\r?\\n|$)`).test(document),
    );
}

test('Forensics owner workload receives scoped dependency facade configuration', () => {
  for (const filePath of bundleFiles) {
    const source = fs.readFileSync(filePath, 'utf8');
    const config = documentNamed(source, 'ConfigMap', 'forensics-service-config');

    assert.ok(config, `${filePath} must render forensics-service-config`);
    for (const contract of [
      'FORENSICS_DEPENDENCY_FACADE_HOST: forensics-dependency-facade',
      "FORENSICS_DEPENDENCY_FACADE_PORT: '7011'",
      'FORENSICS_DEPENDENCY_JWT_SECRET_FILE:',
      'VV_TENANT_MENU_CONFIG_JSON:',
      'FORENSICS_REDIS_AUTHORITY_STATUS: gateway-realtime-owner-transport-no-direct-credential',
      'FORENSICS_CALLBACK_CLIENT_ID:',
      'FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON:',
    ]) {
      assert.match(config, new RegExp(contract.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    }
  }
});

test('Forensics CSI mount uses only its scoped dependency credential', () => {
  for (const filePath of bundleFiles) {
    const source = fs.readFileSync(filePath, 'utf8');
    const provider = documentNamed(
      source,
      'SecretProviderClass',
      'forensics-service-secret-manager-placeholder',
    );

    assert.ok(provider, `${filePath} must render the Forensics SecretProviderClass`);
    assert.match(provider, /-forensics-dependency-jwt-secret\/versions\//);
    assert.match(provider, /path: "FORENSICS_DEPENDENCY_JWT_SECRET"/);
    assert.doesNotMatch(provider, /api-internal-service-token|api-redis-url/);
  }
});

test('Forensics owner egress is limited to DNS and its dependency facade', () => {
  for (const filePath of bundleFiles) {
    const source = fs.readFileSync(filePath, 'utf8');
    const policy = documentNamed(source, 'NetworkPolicy', 'forensics-owner-dependencies-egress');

    assert.ok(policy, `${filePath} must render Forensics owner egress`);
    assert.match(policy, /app\.kubernetes\.io\/name: forensics-service/);
    assert.match(policy, /app\.kubernetes\.io\/name: forensics-dependency-facade/);
    assert.match(policy, /port: 53[\s\S]*protocol: UDP/);
    assert.match(policy, /port: 7011[\s\S]*protocol: TCP/);
    assert.match(policy, /kubernetes\.io\/metadata\.name: kube-system/);
    assert.doesNotMatch(policy, /port: 6379|forensics-redis-ip/);
    assert.doesNotMatch(policy, /0\.0\.0\.0\/0/);
  }
});

test('Forensics dependency facade can reach only its declared owner services', () => {
  const facadeSource = fs.readFileSync(
    'deploy/helm/veyviz-hub/templates/forensics-dependency-facade.yaml',
    'utf8',
  );
  const facadePolicy = documentNamed(
    facadeSource,
    'NetworkPolicy',
    'forensics-dependency-facade-boundary',
  );

  assert.ok(facadePolicy, 'dependency facade NetworkPolicy must render');
  for (const owner of [
    'topology-service',
    'watchlist-service',
    'recordings-service',
    'policy-audit-service',
    'device-identity-service',
  ]) {
    assert.match(facadePolicy, new RegExp(`app\\.kubernetes\\.io/name: ${owner}`));
  }
  assert.match(facadePolicy, /device-identity-service[\s\S]*port: 7012/);

  for (const filePath of bundleFiles) {
    const source = fs.readFileSync(filePath, 'utf8');
    const platformCore = documentNamed(source, 'NetworkPolicy', 'platform-core-ingress-boundary');
    const recordings = documentNamed(source, 'NetworkPolicy', 'recordings-ingress-boundary');
    const watchlist = documentNamed(source, 'NetworkPolicy', 'watchlist-ingress-boundary');

    assert.ok(platformCore && recordings && watchlist, `${filePath} owner ingress must render`);
    assert.match(platformCore, /forensics-dependency-facade[\s\S]*port: 7001/);
    assert.match(platformCore, /forensics-dependency-facade[\s\S]*port: 7012/);
    assert.match(recordings, /forensics-dependency-facade[\s\S]*port: 7001/);
    assert.match(watchlist, /forensics-dependency-facade[\s\S]*port: 7001/);
  }
});

test('Forensics processor egress is HTTPS-only and excludes private networks when enabled', () => {
  for (const filePath of bundleFiles) {
    const source = fs.readFileSync(filePath, 'utf8');
    const policy = documentNamed(source, 'NetworkPolicy', 'forensics-processor-egress-placeholder');

    assert.ok(policy, `${filePath} must render the processor egress policy`);
    assert.match(policy, /forensics-processor-enabled/);
    assert.match(policy, /port: 443[\s\S]*protocol: TCP/);
    assert.match(policy, /cidr: 0\.0\.0\.0\/0/);
    for (const privateCidr of [
      '10.0.0.0/8',
      '100.64.0.0/10',
      '127.0.0.0/8',
      '169.254.0.0/16',
      '172.16.0.0/12',
      '192.168.0.0/16',
    ]) {
      assert.match(policy, new RegExp(privateCidr.replaceAll('.', '\\.').replace('/', '\\/')));
    }
  }
});

test('production deployment grants broad auth only to the dependency facade', () => {
  const values = yaml.load(
    fs.readFileSync('deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml', 'utf8'),
  );
  const terraform = JSON.parse(
    fs.readFileSync('deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json', 'utf8'),
  );

  void values;
  const broad =
    terraform.secret_access_bindings['vevyiz-tenants-premium-cell-api-internal-service-token'];
  assert.ok(broad.includes('forensics-dependency-facade'));
  assert.ok(!broad.includes('forensics-service'));
  assert.deepEqual(terraform.secret_access_bindings['vevyiz-tenants-premium-cell-api-redis-url'], [
    'api-gateway-core',
    'forensics-dependency-facade',
    'iam-service',
  ]);
});

test('production overlay uses the live cluster DNS service IP', () => {
  const values = yaml.load(
    fs.readFileSync('deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml', 'utf8'),
  );
  assert.equal(values.runtimePlaceholders['cluster-dns-ip'], '10.53.0.10');
});
