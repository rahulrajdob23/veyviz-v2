import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import test from 'node:test';
import yaml from 'js-yaml';

import { analyzeRenderedManifests } from './validate-helm-runtime-chart.mjs';

// machineIngress.mode: "tailscale" is the inherited private-tailnet shape that
// production runs. "public-lb" puts the connector gateway on a real external
// Google passthrough load balancer, which is only allowed while every published
// port is mutually authenticated.
//
// The RTSP half of that is terminated by the gateway rather than by MediaMTX on
// purpose: the pinned bluenviron/mediamtx:1.15.5 reference configuration has
// rtspEncryption / rtspsAddress / rtspServerCert / rtspServerKey and no
// client-CA or verify key anywhere in the file, so RTSPS served by MediaMTX
// would authenticate the server to the camera and nothing in the other
// direction.

function helmTemplate(set) {
  const args = [
    'template',
    'machine-ingress-mode',
    'deploy/helm/veyviz-hub',
    '--namespace',
    'veyviz-product',
    '-f',
    'deploy/helm/veyviz-hub/values.yaml',
    '-f',
    'deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml',
    '-s',
    'templates/machine-ingress-tailscale.yaml',
  ];
  for (const entry of set ?? []) args.push('--set', entry);

  let result;
  for (const executable of process.platform === 'win32' ? ['helm.exe', 'helm'] : ['helm']) {
    result = childProcess.spawnSync(executable, args, {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (result.error?.code !== 'ENOENT') break;
  }
  return result;
}

function renderedDocuments(set) {
  const result = helmTemplate(set);
  assert.equal(result?.status, 0, result?.stderr || result?.stdout || 'helm template failed');
  return yaml.loadAll(result.stdout).filter(Boolean);
}

function renderFailure(set) {
  const result = helmTemplate(set);
  assert.notEqual(result?.status, 0, 'helm template was expected to fail and did not');
  return `${result?.stdout ?? ''}\n${result?.stderr ?? ''}`;
}

test('public machine ingress fails closed when the mutually authenticated listener is off', () => {
  // A public address with plaintext 8554 behind it lets anyone on the internet
  // publish video into the hub. Rendering must stop rather than ship the port.
  const withoutRtsps = renderFailure(['machineIngress.mode=public-lb']);
  assert.match(withoutRtsps, /machineIngress\.rtsps\.enabled=true/);
  assert.match(withoutRtsps, /unauthenticated RTSP publishes from the internet/);

  const publishingPlainRtsp = renderFailure([
    'machineIngress.mode=public-lb',
    'machineIngress.rtsps.enabled=true',
    'machineIngress.publicLb.ports={rtsp,rtsps,mqtts}',
  ]);
  assert.match(publishingPlainRtsp, /only contain mutually authenticated ports/);
  assert.match(publishingPlainRtsp, /"rtsp" is not one of them/);

  const unknownMode = renderFailure(['machineIngress.mode=carrier-pigeon']);
  assert.match(unknownMode, /machineIngress\.mode must be "tailscale" or "public-lb"/);
});

test('tailscale mode renders the private tailnet gateway and no TLS material', () => {
  const documents = renderedDocuments();

  const services = documents.filter((document) => document.kind === 'Service');
  assert.deepEqual(
    services.map((document) => document.metadata?.name),
    ['machine-ingress-tailnet'],
  );
  assert.equal(services[0].spec?.loadBalancerClass, 'tailscale');
  assert.equal(services[0].metadata?.namespace, 'veyviz-machine-ingress');

  assert.equal(documents.filter((document) => document.kind === 'SecretProviderClass').length, 0);

  const config = documents.find(
    (document) =>
      document.kind === 'ConfigMap' &&
      document.metadata?.name === 'machine-ingress-tcp-gateway-config',
  );
  assert.doesNotMatch(config.data['haproxy.cfg'], /rtsps_publish/);
  assert.doesNotMatch(config.data['haproxy.cfg'], /verify required/);

  const deployment = documents.find((document) => document.kind === 'Deployment');
  assert.equal(deployment.metadata?.namespace, 'veyviz-machine-ingress');
  assert.equal(deployment.spec.template.spec.initContainers, undefined);
});

test('public-lb mode terminates RTSPS with client-certificate verification', () => {
  const documents = renderedDocuments([
    'machineIngress.mode=public-lb',
    'machineIngress.rtsps.enabled=true',
  ]);

  const services = documents.filter((document) => document.kind === 'Service');
  assert.deepEqual(
    services.map((document) => document.metadata?.name),
    ['machine-ingress-public'],
    'the tailnet Service must not also render in public-lb mode',
  );
  const service = services[0];
  assert.equal(service.spec?.type, 'LoadBalancer');
  assert.equal(service.spec?.loadBalancerClass, undefined);
  assert.deepEqual(
    service.spec.ports.map((port) => port.port).sort((a, b) => a - b),
    [8555, 8883],
    'only mutually authenticated ports may reach a public address',
  );
  assert.equal(
    Object.keys(service.metadata?.annotations ?? {}).filter((key) =>
      key.startsWith('tailscale.com/'),
    ).length,
    0,
  );
  assert.equal(documents.filter((document) => document.kind === 'ProxyGroup').length, 0);

  const config = documents.find(
    (document) =>
      document.kind === 'ConfigMap' &&
      document.metadata?.name === 'machine-ingress-tcp-gateway-config',
  );
  assert.match(
    config.data['haproxy.cfg'],
    /bind \*:8555 ssl crt \S+ ca-file \S*DEVICE_CA_CERT verify required/,
  );

  // The RTSPS client CA has to be the same authority VerneMQ checks MQTT client
  // certificates against, or "mutual TLS" means two unrelated trust stores.
  const provider = documents.find((document) => document.kind === 'SecretProviderClass');
  assert.equal(provider.metadata?.name, 'machine-ingress-rtsps-secret-provider');
  assert.match(provider.spec.parameters.secrets, /live-video-device-ca-cert/);
  assert.match(provider.spec.parameters.secrets, /live-video-mqtt-server-cert/);
  assert.match(provider.spec.parameters.secrets, /live-video-mqtt-server-key/);

  const deployment = documents.find((document) => document.kind === 'Deployment');
  assert.equal(deployment.metadata?.namespace, 'veyviz-product');
  assert.equal(deployment.spec.template.spec.serviceAccountName, 'mediamtx');
  assert.equal(deployment.spec.template.spec.initContainers.length, 1);
  assert.equal(
    deployment.spec.template.metadata.labels['veyviz.io/service-pack'],
    'live-video',
    'without this label live-video-private-first-boundary blocks the hop to mediamtx:8554',
  );

  const policy = documents.find((document) => document.kind === 'NetworkPolicy');
  const openPorts = (policy.spec.ingress ?? [])
    .flatMap((rule) => rule.ports ?? [])
    .map((entry) => entry.port)
    .sort((a, b) => a - b);
  assert.deepEqual(openPorts, [8555, 8883]);
});

test('chart validator refuses a public machine-ingress Service without proven mutual TLS', () => {
  const publicService = [
    'apiVersion: v1',
    'kind: Service',
    'metadata:',
    '  name: machine-ingress-public',
    '  namespace: veyviz-product',
    'spec:',
    '  type: LoadBalancer',
    '  selector:',
    '    app.kubernetes.io/name: machine-ingress-tcp-gateway',
    '  ports:',
    '    - port: 8555',
    '      protocol: TCP',
    '    - port: 8883',
    '      protocol: TCP',
    '',
  ].join('\n');

  const vernemqRequiresCertificates = [
    'apiVersion: v1',
    'kind: ConfigMap',
    'metadata:',
    '  name: vernemq-config',
    'data:',
    "  DOCKER_VERNEMQ_LISTENER__SSL__DEFAULT__REQUIRE_CERTIFICATE: 'on'",
    '',
  ].join('\n');

  const gatewayConfig = (bind) =>
    [
      'apiVersion: v1',
      'kind: ConfigMap',
      'metadata:',
      '  name: machine-ingress-tcp-gateway-config',
      'data:',
      '  haproxy.cfg: |',
      '    frontend rtsps_publish',
      `      bind ${bind}`,
      '',
    ].join('\n');

  const verified = '*:8555 ssl crt /run/haproxy-rtsps/server.pem ca-file /ca verify required';
  const serverAuthenticatedOnly = '*:8555 ssl crt /run/haproxy-rtsps/server.pem';

  // TLS with no client-certificate check: exactly the state MediaMTX would
  // leave us in if it served RTSPS itself.
  const noClientVerification = analyzeRenderedManifests(
    [publicService, vernemqRequiresCertificates, gatewayConfig(serverAuthenticatedOnly)].join(
      '---\n',
    ),
  );
  assert.equal(noClientVerification.valid, false);
  assert.match(
    noClientVerification.issues.join('\n'),
    /machine-ingress-public is a public LoadBalancer/,
  );

  // VerneMQ stops requiring a client certificate: public 8883 becomes anonymous.
  const mqttUnverified = analyzeRenderedManifests(
    [publicService, gatewayConfig(verified)].join('---\n'),
  );
  assert.equal(mqttUnverified.valid, false);
  assert.match(mqttUnverified.issues.join('\n'), /machine-ingress-public is a public LoadBalancer/);

  // Plain RTSP added back onto the public address.
  const withPlainRtsp = analyzeRenderedManifests(
    [
      publicService.replace(
        '    - port: 8555',
        '    - port: 8554\n      protocol: TCP\n    - port: 8555',
      ),
      vernemqRequiresCertificates,
      gatewayConfig(verified),
    ].join('---\n'),
  );
  assert.equal(withPlainRtsp.valid, false);
  assert.match(withPlainRtsp.issues.join('\n'), /machine-ingress-public is a public LoadBalancer/);

  // All three proofs present: accepted, and the raw-port ban does not fire.
  const proven = analyzeRenderedManifests(
    [publicService, vernemqRequiresCertificates, gatewayConfig(verified)].join('---\n'),
  );
  assert.doesNotMatch(proven.issues.join('\n'), /machine-ingress-public/);
  assert.doesNotMatch(proven.issues.join('\n'), /raw RTSP\/MQTT must not be exposed/);
});
