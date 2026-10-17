import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import yaml from 'js-yaml';

function helmBinary() {
  for (const candidate of ['helm', 'helm.exe']) {
    const probe = childProcess.spawnSync(candidate, ['version', '--short'], {
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });
    if (probe.status === 0) return candidate;
  }
  throw new Error('helm binary not found');
}

function render(extraSetArgs = [], { includeTenantValues = true } = {}) {
  const helm = helmBinary();
  const args = [
    'template',
    'vevyiz-tenants',
    'deploy/helm/veyviz-hub',
    '-n',
    'vevyiz-tenants',
    '-f',
    'deploy/helm/veyviz-hub/values.yaml',
    ...(includeTenantValues
      ? ['-f', 'deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml']
      : []),
    ...extraSetArgs,
  ];
  const result = childProcess.spawnSync(helm, args, {
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

function renderedResource(rendered, kind, name) {
  const resource = yaml
    .loadAll(rendered)
    .find((document) => document?.kind === kind && document.metadata?.name === name);
  assert.ok(resource, `${kind}/${name} not rendered`);
  return resource;
}

test('Redis publisher gateway stays absent until explicitly enabled', () => {
  const rendered = render([], { includeTenantValues: false });

  assert.doesNotMatch(rendered, /name: redis-publisher-gateway/);
  assert.doesNotMatch(rendered, /tailscale\.com\/hostname: veyviz-tenants-redis-publisher/);
});

test('vevyiz tenant overlay keeps Redis publisher runtime activated', () => {
  const rendered = render();

  assert.match(rendered, /kind: StatefulSet[\s\S]*name: redis-publisher-gateway/);
  assert.match(rendered, /kind: Deployment[\s\S]*name: redis-publisher-bridge/);
  assert.match(rendered, /kind: Service[\s\S]*name: redis-publisher-gateway-tailnet/);
  assert.match(rendered, /tailscale\.com\/hostname: "?veyviz-tenants-redis-publisher"?/);
});

test('Redis publisher gateway renders private Redis plus Tailscale exposure when enabled', () => {
  const rendered = render(
    [
      '--set',
      'redisPublisherGateway.enabled=true',
      '--set',
      'redisPublisherGateway.tailscale.enabled=true',
      '--set',
      'redisPublisherGateway.tailscale.hostname=veyviz-tenants-redis-publisher',
    ],
    { includeTenantValues: false },
  );

  assert.match(rendered, /kind: StatefulSet[\s\S]*name: redis-publisher-gateway/);
  assert.match(
    rendered,
    /image: "redis@sha256:bd999b5cfee25fb24b8320a31fddbd69f462df44c8138c66e369582937beebc0"/,
  );
  assert.doesNotMatch(rendered, /image: "redis:7-alpine"/);
  assert.match(rendered, /REDIS_PUBLISHER_GATEWAY_ADMIN_PASSWORD_FILE/);
  assert.match(rendered, /--port 0/);
  assert.match(rendered, /--tls-port 6379/);
  assert.match(rendered, /--tls-auth-clients no/);
  assert.match(rendered, /--tls-ca-cert-file \/run\/internal-http-pki\/internal-http-ca\.crt/);
  assert.match(rendered, /--tls-cert-file \/run\/internal-http-pki\/redis-publisher-gateway\.crt/);
  assert.match(rendered, /--tls-key-file \/run\/internal-http-pki\/redis-publisher-gateway\.key/);
  assert.match(rendered, /secretName: "internal-http-pki"/);
  assert.match(rendered, /redis-publisher-gateway-admin-password/);
  assert.match(rendered, /kind: Service[\s\S]*name: redis-publisher-gateway/);
  assert.match(rendered, /kind: Service[\s\S]*name: redis-publisher-gateway-tailnet/);
  assert.match(rendered, /loadBalancerClass: tailscale/);
  assert.match(rendered, /tailscale\.com\/hostname: "?veyviz-tenants-redis-publisher"?/);
  assert.doesNotMatch(rendered, /tailscale\.com\/proxy-group/);
  assert.match(rendered, /port: 16379/);
  assert.match(rendered, /targetPort: redis/);
  assert.match(rendered, /redis-publisher-gateway\.crt:/);
  assert.match(rendered, /redis-publisher-gateway\.key:/);
  assert.match(rendered, /storage: "4Gi"/);
  assert.match(rendered, /storageClassName: "dynamic-rwo"/);
});

test('Redis publisher runtime constrains egress to required data-plane paths', () => {
  const rendered = render([
    '--set',
    'redisPublisherBridge.enabled=true',
    '--set',
    'redisPublisherGateway.enabled=true',
    '--set',
    'redisPublisherGateway.tailscale.enabled=true',
  ]);
  const bridgePolicy = renderedResource(
    rendered,
    'NetworkPolicy',
    'redis-publisher-bridge-boundary',
  );
  const gatewayPolicy = renderedResource(
    rendered,
    'NetworkPolicy',
    'redis-publisher-gateway-boundary',
  );

  assert.deepEqual(bridgePolicy.spec.policyTypes, ['Ingress', 'Egress']);
  assert.deepEqual(gatewayPolicy.spec.policyTypes, ['Ingress', 'Egress']);
  assert.equal(bridgePolicy.spec.ingress, undefined, 'explicit Ingress with omitted rules denies inbound traffic');
  assert.equal(gatewayPolicy.spec.egress, undefined, 'explicit Egress with omitted rules denies outbound traffic');

  const serializedBridgeEgress = JSON.stringify(bridgePolicy.spec.egress);
  assert.match(serializedBridgeEgress, /"app\.kubernetes\.io\/name":"redis-publisher-gateway"/);
  assert.match(serializedBridgeEgress, /"app\.kubernetes\.io\/name":"topology-service"/);
  assert.match(serializedBridgeEgress, /"kubernetes\.io\/metadata\.name":"kube-system"/);
  assert.match(serializedBridgeEgress, /"k8s-app":"kube-dns"/);
  assert.match(serializedBridgeEgress, /"port":6379/);
  assert.match(serializedBridgeEgress, /"port":7001/);
  assert.match(serializedBridgeEgress, /"port":53/);
  assert.match(serializedBridgeEgress, /10\.176\.202\.147\/32/);
  assert.doesNotMatch(serializedBridgeEgress, /0\.0\.0\.0\/0/);
});

test('Redis publisher bridge is allowed to reach topology registry ingress', () => {
  const rendered = render([
    '--set',
    'redisPublisherBridge.enabled=true',
    '--set',
    'redisPublisherGateway.enabled=true',
  ]);
  const platformCorePolicy = renderedResource(
    rendered,
    'NetworkPolicy',
    'platform-core-ingress-boundary',
  );

  const serializedIngress = JSON.stringify(platformCorePolicy.spec.ingress);
  assert.match(serializedIngress, /"app\.kubernetes\.io\/name":"redis-publisher-bridge"/);
  assert.match(serializedIngress, /"port":7001/);
});

test('Redis publisher bridge renders dynamic registry wiring when enabled', () => {
  const rendered = render(['--set', 'redisPublisherBridge.enabled=true']);
  const bridgeDeployment = renderedResource(rendered, 'Deployment', 'redis-publisher-bridge');
  const bridgeSecretProviderClass = renderedResource(
    rendered,
    'SecretProviderClass',
    'redis-publisher-bridge-secret-manager-owner-v2',
  );

  assert.match(rendered, /kind: Deployment[\s\S]*name: redis-publisher-bridge/);
  assert.match(rendered, /REDIS_PUBLISHER_RUNTIME_REGISTRY_ENABLED: "true"/);
  assert.match(rendered, /REDIS_PUBLISHER_REGISTRY_REFRESH_MS: "60000"/);
  assert.match(rendered, /TOPOLOGY_SERVICE_HOST: topology-service/);
  assert.match(rendered, /TOPOLOGY_SERVICE_PORT: "7001"/);
  assert.match(
    rendered,
    /name: REDIS_ANALYTICS_URL_FILE[\s\S]*value: \/run\/secrets\/veyviz\/REDIS_ANALYTICS_URL/,
  );
  assert.match(
    rendered,
    /name: INTERNAL_SERVICE_TOKEN_FILE[\s\S]*value: \/run\/secrets\/veyviz\/INTERNAL_SERVICE_TOKEN/,
  );
  assert.match(
    rendered,
    /name: NODE_EXTRA_CA_CERTS[\s\S]*value: \/run\/internal-http-pki\/node-extra-ca-bundle\.crt/,
  );
  assert.match(rendered, /analytics-redis-url\/versions/);
  assert.match(rendered, /api-internal-service-token\/versions/);
  assert.doesNotMatch(rendered, /redis-publisher-acl-fragment\/versions/);
  assert.doesNotMatch(rendered, /REDIS_PUBLISHER_ACL_FRAGMENT_FILE/);
  assert.match(
    bridgeDeployment.spec.template.metadata.annotations[
      'checksum.veyviz.com/spc-redis-publisher-bridge'
    ],
    /^[a-f0-9]{64}$/,
  );
  assert.equal(bridgeSecretProviderClass.metadata.annotations['helm.sh/hook'], undefined);
});

test('Redis publisher lifecycle owner advertises runtime when bridge and gateway are enabled', () => {
  const rendered = render([
    '--set',
    'redisPublisherBridge.enabled=true',
    '--set',
    'redisPublisherGateway.enabled=true',
    '--set',
    'redisPublisherGateway.tailscale.enabled=true',
    '--set',
    'redisPublisherGateway.tailscale.hostname=veyviz-tenants-redis-publisher',
    '--set',
    'redisPublisherGateway.tailscale.tailnetDomain=tail4507f4.ts.net',
  ]);
  const lifecycleConfig = renderedResource(
    rendered,
    'ConfigMap',
    'redis-publisher-lifecycle-service-config',
  );
  const lifecycleDeployment = renderedResource(
    rendered,
    'Deployment',
    'redis-publisher-lifecycle-service',
  );
  const lifecycleAnnotations = lifecycleDeployment.spec.template.metadata.annotations;

  assert.equal(lifecycleConfig.data.REDIS_PUBLISHER_DATA_PLANE_ACTIVE, 'true');
  assert.equal(lifecycleConfig.data.REDIS_PUBLISHER_GATEWAY_REACHABLE, 'true');
  assert.equal(lifecycleConfig.data.REDIS_PUBLISHER_ACL_STATUS, 'applied');
  assert.equal(
    lifecycleConfig.data.REDIS_EXTERNAL_HOST,
    'veyviz-tenants-redis-publisher.tail4507f4.ts.net',
  );
  assert.equal(lifecycleConfig.data.REDIS_EXTERNAL_PORT, '16379');
  assert.equal(
    lifecycleConfig.data.REDIS_EXTERNAL_CA_CERT_FILE,
    '/run/internal-http-pki/internal-http-ca.crt',
  );
  assert.match(
    lifecycleAnnotations['checksum.veyviz.com/redis-publisher-topology-runtime'],
    /^[a-f0-9]{64}$/,
  );
});

test('Redis publisher gateway certificate includes Tailnet external DNS name', () => {
  const rendered = render([
    '--set',
    'redisPublisherGateway.enabled=true',
    '--set',
    'redisPublisherGateway.tailscale.enabled=true',
    '--set',
    'redisPublisherGateway.tailscale.hostname=veyviz-tenants-redis-publisher',
    '--set',
    'redisPublisherGateway.tailscale.tailnetDomain=tail4507f4.ts.net',
  ]);
  const pkiSecret = renderedResource(rendered, 'Secret', 'internal-http-pki');
  const certPem = Buffer.from(pkiSecret.data['redis-publisher-gateway.crt'], 'base64').toString(
    'utf8',
  );
  const tailnetHostMarker = Buffer.from(
    pkiSecret.data['redis-publisher-gateway-tailnet-host'],
    'base64',
  ).toString('utf8');
  const cert = new X509Certificate(certPem);

  assert.equal(tailnetHostMarker, 'veyviz-tenants-redis-publisher.tail4507f4.ts.net');
  assert.match(
    cert.subjectAltName ?? '',
    /DNS:redis-publisher-gateway\.vevyiz-tenants\.svc\.cluster\.local/u,
  );
  assert.match(
    cert.subjectAltName ?? '',
    /DNS:veyviz-tenants-redis-publisher\.tail4507f4\.ts\.net/u,
  );
});

test('production pins the approved Redis publisher CA fingerprint and Helm fails closed on drift', () => {
  const productionValues = readFileSync(
    'deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml',
    'utf8',
  );
  const template = readFileSync('deploy/helm/veyviz-hub/templates/internal-http-pki.yaml', 'utf8');

  assert.match(
    productionValues,
    /expectedCaSha256:\s*6afafe66ef025599023bf59e48532ec33abc34e3b307622bb86db1113fb4fed2/u,
  );
  assert.match(template, /internalHttpPki\.expectedCaSha256/u);
  assert.match(template, /b64dec \| sha256sum/u);
  assert.match(template, /stop reconciliation and restore approved PKI material/u);
  assert.match(template, /veyviz\.io\/internal-http-ca-sha256/u);
});

test('Redis publisher bridge mounts static ACL fragment only when runtime registry is disabled', () => {
  const rendered = render([
    '--set',
    'redisPublisherBridge.enabled=true',
    '--set',
    'redisPublisherBridge.runtimeRegistry.enabled=false',
  ]);

  assert.match(rendered, /REDIS_PUBLISHER_RUNTIME_REGISTRY_ENABLED: "false"/);
  assert.match(rendered, /redis-publisher-acl-fragment\/versions/);
  assert.match(rendered, /REDIS_PUBLISHER_ACL_FRAGMENT_FILE/);
});

test('Redis publisher gateway activation fails fast if preserved PKI secret lacks gateway material', () => {
  const template = readFileSync('deploy/helm/veyviz-hub/templates/internal-http-pki.yaml', 'utf8');

  assert.match(template, /internalHttpPki\.rotation\.nonce is required/);
  assert.match(template, /if and \$existing \(not \$rotationEnabled\)/);
  assert.match(template, /veyviz\.io\/internal-http-pki-rotation-mode/);
  assert.match(template, /redisPublisherGateway\.enabled/);
  assert.match(template, /hasKey\s+\$existing\.data\s+"redis-publisher-gateway\.crt"/);
  assert.match(template, /hasKey\s+\$existing\.data\s+"redis-publisher-gateway\.key"/);
  assert.match(template, /hasKey\s+\$existing\.data\s+"redis-publisher-gateway-tailnet-host"/);
  assert.match(
    template,
    /ne \(index \$existing\.data "redis-publisher-gateway-tailnet-host"\) \(\$redisPublisherGatewayTailnetHost \| b64enc\)/,
  );
  assert.match(template, /redis-publisher-gateway\.crt includes the Tailnet DNS SAN/);
  assert.match(template, /fail\s+\(printf "existing internalHttpPki secret %s is missing %s/);
});

test('extracted owner activation fails fast if preserved PKI lacks owner certificates', () => {
  const template = readFileSync('deploy/helm/veyviz-hub/templates/internal-http-pki.yaml', 'utf8');

  assert.match(template, /\.Values\.iamService\.enabled/);
  assert.match(template, /\.Values\.redisPublisherLifecycleService\.enabled/);
  assert.match(template, /"name" "iam-service"/);
  assert.match(template, /"name" "redis-publisher-lifecycle-service"/);
  assert.match(template, /range \$extension := list "crt" "key"/);
  assert.match(template, /run an approved Helm internalHttpPki rotation/);
});
