import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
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

function renderHelm(extraValues = '', valueFiles = []) {
  const helm = findHelm();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-keycloak-admin-'));
  const valuesPath = path.join(tempDir, 'values.yaml');
  fs.writeFileSync(valuesPath, extraValues, 'utf8');

  try {
    const helmArgs = ['template', 'veyviz-prod', chartPath, '--namespace', 'veyviz-prod'];
    for (const valueFile of valueFiles) {
      helmArgs.push('-f', path.resolve(repoRoot, valueFile));
    }
    helmArgs.push('-f', valuesPath);

    const result = childProcess.spawnSync(helm, helmArgs, {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return yaml
      .loadAll(result.stdout)
      .filter((document) => document && typeof document === 'object');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

test('private Keycloak admin Tailscale path is opt-in and does not render by default', () => {
  const documents = renderHelm('');
  const privateAdminResources = documents.filter((document) =>
    String(document?.metadata?.name ?? '').includes('keycloak-admin-tailscale'),
  );

  assert.deepEqual(privateAdminResources, []);
});

test('private Keycloak admin Tailscale path renders HTTPS L7 Ingress', () => {
  const documents = renderHelm(`
keycloakAdminPrivateAccess:
  enabled: true
  hostname: keycloak-admin-prod
  tailnetDomain: tail4507f4.ts.net
`);

  const service = documents.find(
    (document) =>
      document?.kind === 'Service' && document?.metadata?.name === 'keycloak-admin-tailscale',
  );
  assert.equal(
    service,
    undefined,
    'admin browser path must not use the HTTP/L3 Tailscale Service pattern',
  );

  const ingress = documents.find(
    (document) =>
      document?.kind === 'Ingress' && document?.metadata?.name === 'keycloak-admin-tailscale',
  );
  assert.ok(ingress, 'expected keycloak-admin-tailscale Ingress');
  assert.equal(ingress.spec.ingressClassName, 'tailscale');
  assert.deepEqual(ingress.spec.tls?.[0]?.hosts, ['keycloak-admin-prod.tail4507f4.ts.net']);
  assert.equal(ingress.spec.rules?.[0]?.host, 'keycloak-admin-prod.tail4507f4.ts.net');
  const backend = ingress.spec.rules?.[0]?.http?.paths?.[0]?.backend?.service;
  assert.equal(backend?.name, 'keycloak');
  assert.equal(backend?.port?.number, 8080);

  const annotations = ingress.metadata.annotations ?? {};
  assert.equal(annotations['tailscale.com/hostname'], 'keycloak-admin-prod');
});

test('cost-cell profile enables HTTPS Tailscale as the primary private Keycloak admin path', () => {
  const documents = renderHelm('', ['deploy/helm/veyviz-hub/values-cost-cell.yaml']);

  const service = documents.find(
    (document) =>
      document?.kind === 'Service' && document?.metadata?.name === 'keycloak-admin-tailscale',
  );
  assert.equal(
    service,
    undefined,
    'cost-cell profile must not expose Keycloak admin through HTTP/L3 Tailscale Service',
  );

  const ingress = documents.find(
    (document) =>
      document?.kind === 'Ingress' && document?.metadata?.name === 'keycloak-admin-tailscale',
  );
  assert.ok(ingress, 'expected keycloak-admin-tailscale Ingress from values-cost-cell.yaml');
  assert.equal(ingress.spec.ingressClassName, 'tailscale');

  const annotations = ingress.metadata.annotations ?? {};
  assert.equal(annotations['tailscale.com/hostname'], 'keycloak-admin-prod');
});

test('cost-cell profile renders Tailscale machine ingress for RTSP and MQTT only', () => {
  const documents = renderHelm('', ['deploy/helm/veyviz-hub/values-cost-cell.yaml']);

  const service = documents.find(
    (document) =>
      document?.kind === 'Service' && document?.metadata?.name === 'machine-ingress-tailnet',
  );
  assert.ok(service, 'expected machine-ingress-tailnet Service');
  assert.equal(service.metadata.namespace, 'veyviz-machine-ingress');
  assert.equal(service.spec.type, 'LoadBalancer');
  assert.equal(service.spec.loadBalancerClass, 'tailscale');
  assert.equal(service.spec.allocateLoadBalancerNodePorts, false);
  assert.equal(service.metadata.annotations['tailscale.com/expose'], undefined);
  assert.equal(
    service.metadata.annotations['tailscale.com/proxy-group'],
    'veyviz-machine-ingress-prod',
  );
  assert.equal(
    service.metadata.annotations['tailscale.com/hostname'],
    'veyviz-machine-ingress-prod',
  );
  assert.deepEqual(
    service.spec.ports.map((port) => port.port).sort((a, b) => a - b),
    [8554, 8883],
  );
  assert.equal(service.spec.selector['app.kubernetes.io/name'], 'machine-ingress-tcp-gateway');

  const proxyGroup = documents.find(
    (document) =>
      document?.kind === 'ProxyGroup' && document?.metadata?.name === 'veyviz-machine-ingress-prod',
  );
  assert.ok(proxyGroup, 'expected machine ingress Tailscale ProxyGroup');
  assert.equal(proxyGroup.metadata.namespace, undefined);
  assert.equal(proxyGroup.spec.type, 'ingress');
  assert.equal(proxyGroup.spec.replicas, 2);

  const gatewayConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' &&
      document?.metadata?.name === 'machine-ingress-tcp-gateway-config',
  );
  assert.ok(gatewayConfig, 'expected machine ingress HAProxy ConfigMap');
  assert.match(
    gatewayConfig.data['haproxy.cfg'],
    /server mediamtx mediamtx\.veyviz-prod\.svc\.cluster\.local:8554 check/,
  );
  assert.match(
    gatewayConfig.data['haproxy.cfg'],
    /server vernemq vernemq\.veyviz-prod\.svc\.cluster\.local:8883 check/,
  );
  assert.ok(gatewayConfig.data['haproxy.cfg'].endsWith('\n'));

  const gatewayPolicy = documents.find(
    (document) =>
      document?.kind === 'NetworkPolicy' &&
      document?.metadata?.name === 'machine-ingress-tcp-gateway-boundary',
  );
  assert.ok(gatewayPolicy, 'expected machine ingress gateway NetworkPolicy');
  const dnsEgress = gatewayPolicy.spec.egress.find((rule) =>
    rule.ports?.some((port) => port.port === 53),
  );
  assert.ok(dnsEgress, 'expected gateway DNS egress rule');
  assert.ok(dnsEgress.to.some((peer) => peer.ipBlock?.cidr === '10.48.0.10/32'));
  assert.ok(dnsEgress.to.some((peer) => peer.ipBlock?.cidr === '10.44.0.0/14'));
  const kubeSystemDnsPeer = dnsEgress.to.find(
    (peer) =>
      peer.namespaceSelector?.matchLabels?.['kubernetes.io/metadata.name'] === 'kube-system',
  );
  assert.ok(kubeSystemDnsPeer, 'expected kube-system DNS egress peer');
  assert.equal(kubeSystemDnsPeer.podSelector, undefined);

  const apiConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'api-gateway-core-config',
  );
  assert.equal(
    apiConfig.data.RTSP_PUBLISH_PUBLIC_BASE,
    'rtsp://veyviz-machine-ingress-prod.tail4507f4.ts.net:8554',
  );
  assert.equal(
    apiConfig.data.MEDIA_MTX_RTSP_PUBLIC_BASE,
    'rtsp://veyviz-machine-ingress-prod.tail4507f4.ts.net:8554',
  );
  assert.equal(
    apiConfig.data.CONNECTOR_MQTT_PUBLIC_URL,
    'mqtts://veyviz-machine-ingress-prod.tail4507f4.ts.net:8883',
  );
  assert.equal(apiConfig.data.MEDIA_MTX_INTERNAL_READ_BYPASS_ENABLED, 'false');
  assert.equal(apiConfig.data.MEDIA_MTX_INTERNAL_READ_CIDRS, '');
});

test('vevyiz-tenants profile can use standalone Tailscale machine ingress without ProxyGroup HA', () => {
  const documents = renderHelm('', [
    'deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml',
  ]);

  const service = documents.find(
    (document) =>
      document?.kind === 'Service' && document?.metadata?.name === 'machine-ingress-tailnet',
  );
  assert.ok(service, 'expected machine-ingress-tailnet Service');
  assert.equal(service.spec.type, 'LoadBalancer');
  assert.equal(service.spec.loadBalancerClass, 'tailscale');
  assert.equal(
    service.metadata.annotations['tailscale.com/hostname'],
    'veyviz-tenants-machine-ingress',
  );
  assert.equal(service.metadata.annotations['tailscale.com/proxy-group'], undefined);

  const proxyGroup = documents.find(
    (document) =>
      document?.kind === 'ProxyGroup' &&
      document?.metadata?.name === 'veyviz-tenants-machine-ingress',
  );
  assert.equal(proxyGroup, undefined);
});

test('IAP admin profile disables Tailscale service and configures Keycloak admin hostname', () => {
  const documents = renderHelm('', [
    'deploy/helm/veyviz-hub/values-cost-cell.yaml',
    'deploy/helm/veyviz-hub/values-idp-admin-iap.yaml',
  ]);

  const tailscaleService = documents.find(
    (document) =>
      document?.kind === 'Service' && document?.metadata?.name === 'keycloak-admin-tailscale',
  );
  assert.equal(tailscaleService, undefined);

  const keycloakConfig = documents.find(
    (document) => document?.kind === 'ConfigMap' && document?.metadata?.name === 'keycloak-config',
  );
  assert.equal(keycloakConfig?.data?.KC_HOSTNAME, 'https://hub.veyviz.com/keycloak');
  assert.equal(keycloakConfig?.data?.KC_HOSTNAME_ADMIN, 'https://idp-admin.veyviz.com/keycloak');

  const bootstrapJob = documents.find(
    (document) =>
      document?.kind === 'Job' && document?.metadata?.name === 'keycloak-prod-bootstrap',
  );
  const bootstrapEnv = Object.fromEntries(
    bootstrapJob?.spec?.template?.spec?.containers?.[0]?.env?.map((entry) => [
      entry.name,
      entry.value,
    ]) ?? [],
  );
  assert.equal(bootstrapEnv.KEYCLOAK_MASTER_FRONTEND_URL, 'https://idp-admin.veyviz.com/keycloak');

  const bootstrapScript = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' &&
      document?.metadata?.name === 'keycloak-prod-bootstrap-script',
  )?.data?.['prod-keycloak-bootstrap.mjs'];
  assert.match(
    bootstrapScript,
    /'post\.logout\.redirect\.uris': `https:\/\/\$\{appHost\}\/\*`/,
    'Keycloak hub-web client should allow localized post-logout redirects on the product host',
  );
  assert.match(
    bootstrapScript,
    /ensureClientProtocolMappers/,
    'Keycloak bootstrap should repair protocol mappers on existing clients, not only new clients',
  );
  assert.match(
    bootstrapScript,
    /'included\.client\.audience': 'hub-api'/,
    'Keycloak hub-web access tokens should include the API Gateway audience',
  );
});

test('Cloud Armor fallback path renders configurable Redis-backed app rate limits', () => {
  const documents = renderHelm(`
runtime:
  apiRateLimitEnabled: 'true'
  apiRateLimitLimit: '55'
  apiRateLimitTtlMs: '45000'
  rateLimitTrustedProxyHops: '1'
  webAuthRateLimitEnabled: 'true'
  webAuthRateLimitLimit: '7'
  webAuthRateLimitWindowMs: '30000'
  webAuthSessionRateLimitEnabled: 'true'
  webAuthSessionRateLimitLimit: '144'
  webAuthSessionRateLimitWindowMs: '90000'
  webBffRateLimitEnabled: 'true'
  webBffRateLimitLimit: '88'
  webBffRateLimitWindowMs: '60000'
`);

  const apiConfig = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' && document?.metadata?.name === 'api-gateway-core-config',
  );
  const webConfig = documents.find(
    (document) => document?.kind === 'ConfigMap' && document?.metadata?.name === 'web-config',
  );

  assert.equal(apiConfig?.data?.API_RATE_LIMIT_ENABLED, 'true');
  assert.equal(apiConfig?.data?.API_RATE_LIMIT_LIMIT, '55');
  assert.equal(apiConfig?.data?.API_RATE_LIMIT_TTL_MS, '45000');
  assert.equal(apiConfig?.data?.RATE_LIMIT_TRUSTED_PROXY_HOPS, '1');
  assert.equal(webConfig?.data?.RATE_LIMIT_TRUSTED_PROXY_HOPS, '1');
  assert.equal(webConfig?.data?.WEB_AUTH_RATE_LIMIT_ENABLED, 'true');
  assert.equal(webConfig?.data?.WEB_AUTH_RATE_LIMIT_LIMIT, '7');
  assert.equal(webConfig?.data?.WEB_AUTH_RATE_LIMIT_WINDOW_MS, '30000');
  assert.equal(webConfig?.data?.WEB_AUTH_SESSION_RATE_LIMIT_ENABLED, 'true');
  assert.equal(webConfig?.data?.WEB_AUTH_SESSION_RATE_LIMIT_LIMIT, '144');
  assert.equal(webConfig?.data?.WEB_AUTH_SESSION_RATE_LIMIT_WINDOW_MS, '90000');
  assert.equal(webConfig?.data?.WEB_BFF_RATE_LIMIT_ENABLED, 'true');
  assert.equal(webConfig?.data?.WEB_BFF_RATE_LIMIT_LIMIT, '88');
  assert.equal(webConfig?.data?.WEB_BFF_RATE_LIMIT_WINDOW_MS, '60000');
});
