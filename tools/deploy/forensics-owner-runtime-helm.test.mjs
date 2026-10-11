import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import test from 'node:test';
import yaml from 'js-yaml';

const bundleFiles = [
  'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
  'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
];

test('dedicated assignment validator credential is generated and granted only to its two owners', () => {
  const suffix = 'device-identity-forensics-validation-jwt-secret';
  const terraform = fs.readFileSync('deploy/terraform/modules/tenant-cell/main.tf', 'utf8');
  assert.ok(terraform.includes(`"\${local.secret_prefix}-${suffix}"`));
  assert.match(terraform, /resource "random_password" "runtime_secret"[\s\S]*?length\s*=\s*48[\s\S]*?special\s*=\s*false/);
  const inputs = JSON.parse(fs.readFileSync('deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json', 'utf8'));
  const name = `veyviz-staging-premium-cell-${suffix}`;
  assert.ok(inputs.secret_names.includes(name));
  assert.deepEqual(inputs.secret_access_bindings[name], ['device-identity-service', 'forensics-service']);
  const defaults = yaml.load(fs.readFileSync('deploy/helm/veyviz-hub/values.yaml', 'utf8'));
  const staging = yaml.load(fs.readFileSync('deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml', 'utf8'));
  assert.equal(defaults.runtimePlaceholders['forensics-ai-inbox-enabled'], 'false');
  assert.equal(staging.runtimePlaceholders['forensics-ai-inbox-enabled'], 'true');
  assert.equal(staging.runtimePlaceholders['forensics-service-tls-enabled'], 'true');
});

test('both native Helm profiles render verified DI assignment validation without credential fanout', () => {
  const key = 'DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET';
  for (const profile of ['default', 'cost-cell']) {
    const rendered = execFileSync('helm', ['template', 'validator-proof', 'deploy/helm/veyviz-hub', '-f', 'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml', '--set', `runtimeBundle.profile=${profile}`], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    const documents = yaml.loadAll(rendered).filter(Boolean);
    const named = (kind, name) => documents.find(document => document.kind === kind && document.metadata?.name === name);
    const identity = named('ConfigMap', 'device-identity-config'), forensics = named('ConfigMap', 'forensics-service-config');
    assert.ok(identity && forensics, profile);
    assert.equal(identity.data.FORENSICS_SERVICE_HOST, 'forensics-service');
    assert.equal(identity.data.FORENSICS_SERVICE_PORT, '7001');
    assert.equal(identity.data.FORENSICS_SERVICE_TLS_ENABLED, 'true');
    assert.equal(forensics.data.FORENSICS_SERVICE_TLS_ENABLED, 'true');
    assert.equal(forensics.data.FORENSICS_AI_INBOX_ENABLED, 'true');
    for (const config of [identity, forensics]) {
      assert.equal(config.data[`${key}_FILE`], `/run/secrets/veyviz/${key}`);
      assert.equal(config.data[key], undefined);
    }
    const holders = documents.filter(document => document.kind === 'SecretProviderClass' && (yaml.load(document.spec.parameters?.secrets ?? '[]') ?? []).some(object => object.path === key));
    assert.deepEqual(holders.map(holder => holder.metadata.name).sort(), ['device-identity-service-secret-manager-owner-v2', 'forensics-service-secret-manager-placeholder']);
    const references = holders.map(holder => yaml.load(holder.spec.parameters.secrets).find(object => object.path === key).resourceName);
    assert.equal(references[0], references[1]);
    assert.match(references[0], /-device-identity-forensics-validation-jwt-secret\/versions\//);
    for (const holder of holders) assert.ok(!(holder.spec.secretObjects ?? []).some(secret => secret.data?.some(object => object.objectName === key)), 'validator remains CSI-file-only');
    const ingress = named('NetworkPolicy', 'forensics-ingress-boundary');
    const allowed = ingress.spec.ingress.filter(rule => rule.from?.some(source => source.podSelector?.matchLabels?.['app.kubernetes.io/name'] === 'device-identity-service'));
    assert.equal(allowed.length, 1);
    assert.deepEqual(allowed[0].ports, [{ port: 7001, protocol: 'TCP' }]);
  }
});

test('Forensics dependency clients inherit each owner transport profile', () => {
  const checksumKey = 'checksum.veyviz.com/forensics-owner-transport';
  const checksums = new Map();
  for (const profile of ['default', 'cost-cell']) {
    const render = (watchlistTls, recordingsTls) => yaml.loadAll(execFileSync('helm', ['template', 'transport-proof', 'deploy/helm/veyviz-hub',
      '-f', 'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml',
      '--set', `runtimeBundle.profile=${profile}`,
      '--set-string', `runtimePlaceholders.watchlist-service-tls-enabled=${watchlistTls},runtimePlaceholders.recordings-service-tls-enabled=${recordingsTls}`],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })).filter(Boolean);
    for (const watchlistTls of ['false', 'true']) {
      for (const recordingsTls of ['false', 'true']) {
        const documents = render(watchlistTls, recordingsTls);
        const named = (kind, name) => documents.find(document => document.kind === kind && document.metadata?.name === name);
        const forensics = named('ConfigMap', 'forensics-service-config').data;
        const watchlist = named('ConfigMap', 'watchlist-service-config').data;
        const recordings = named('ConfigMap', 'recordings-service-config').data;
        assert.equal(forensics.WATCHLIST_SERVICE_TLS_ENABLED, watchlistTls);
        assert.equal(forensics.WATCHLIST_SERVICE_TLS_ENABLED, watchlist.WATCHLIST_SERVICE_TLS_ENABLED);
        assert.equal(forensics.RECORDINGS_SERVICE_TLS_ENABLED, recordingsTls);
        assert.equal(forensics.RECORDINGS_SERVICE_TLS_ENABLED, recordings.RECORDINGS_SERVICE_TLS_ENABLED);
        assert.equal(forensics.FORENSICS_SERVICE_TLS_ENABLED, 'true');
        assert.equal(forensics.INTERNAL_SERVICE_CERT_DIR, '/run/internal-http-pki');
        const facade = named('Deployment', 'forensics-dependency-facade').spec.template.spec.containers[0];
        assert.ok(facade.envFrom.some(entry => entry.configMapRef?.name === 'forensics-service-config'));
        const expectedChecksum = createHash('sha256').update(`WATCHLIST_SERVICE_TLS_ENABLED=${watchlistTls}\nRECORDINGS_SERVICE_TLS_ENABLED=${recordingsTls}\n`).digest('hex');
        checksums.set(`${profile}/${watchlistTls}/${recordingsTls}`, expectedChecksum);
        for (const name of ['forensics-service', 'forensics-dependency-facade']) {
          const annotations = named('Deployment', name).spec.template.metadata.annotations;
          assert.equal(annotations[checksumKey], expectedChecksum);
          if (name === 'forensics-dependency-facade') assert.ok(Object.hasOwn(annotations, 'rollout.veyviz.com/internal-http-pki'));
          if (name === 'forensics-service') assert.equal(annotations['checksum.veyviz.com/configmap-forensics-service-config'], 'sha256:d06c043f82f3d0b9b3000b7630e9bc18a1a3db51feb06bfb7b1f23a776bec067');
        }
        assert.equal(named('Job', 'forensics-migrate').spec.template.metadata.annotations[checksumKey], undefined);
        assert.deepEqual(documents.filter(document => document.spec?.template?.metadata?.annotations?.[checksumKey]).map(document => document.metadata.name).sort(), ['forensics-dependency-facade', 'forensics-service']);
        if (watchlistTls === recordingsTls) {
          const repeated = render(watchlistTls, recordingsTls);
          for (const name of ['forensics-service', 'forensics-dependency-facade']) {
            const again = repeated.find(document => document.kind === 'Deployment' && document.metadata.name === name);
            assert.deepEqual(again.spec.template.metadata.annotations, named('Deployment', name).spec.template.metadata.annotations);
          }
        }
      }
    }
    assert.notEqual(checksums.get(`${profile}/false/false`), checksums.get(`${profile}/true/false`));
    assert.notEqual(checksums.get(`${profile}/false/false`), checksums.get(`${profile}/false/true`));
  }
});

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
