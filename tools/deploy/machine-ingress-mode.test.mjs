import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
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

function helmTemplate(set, { staging = false, all = false } = {}) {
  const namespace = staging ? 'veyviz-staging' : 'veyviz-product';
  const args = [
    'template',
    'machine-ingress-mode',
    'deploy/helm/veyviz-hub',
    '--namespace',
    namespace,
    '-f',
    'deploy/helm/veyviz-hub/values.yaml',
    '-f',
    `deploy/helm/veyviz-hub/${namespace}-premium-shared-cost.yaml`,
  ];
  if (!all) args.push('-s', 'templates/machine-ingress.yaml');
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

function renderedDocuments(set, options) {
  const result = helmTemplate(set, options);
  assert.equal(result?.status, 0, result?.stderr || result?.stdout || 'helm template failed');
  return yaml.loadAll(result.stdout).filter(Boolean);
}

test('staging AI MQTT preserves connector access and renders only after explicit opt-in', () => {
  const options = { staging: true, all: true };
  const documents = renderedDocuments([], options);
  const publicIngress = documents.find((document) => document.metadata?.name === 'machine-ingress-public');
  assert.ok(publicIngress.spec.ports.some((port) => port.port === 8883));
  assert.ok(publicIngress.spec.ports.every((port) => port.port !== 8885));
  assert.ok(documents.every((document) => document.metadata?.name !== 'ai-client-mqtt'));
  const invalid = helmTemplate(['aiClientMqtt.enabled=true'], options);
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /AI MQTT requires a digest-pinned mqtt-bridge image/);
});

test('staging cloud RTSP readers opt in to a shared mTLS listener and still require read tickets', () => {
  const find = (documents, kind, name) => documents.find(
    (document) => document.kind === kind && document.metadata?.name === name,
  );
  const options = { staging: true, all: true };
  const baseline = renderedDocuments([], options);
  const documents = renderedDocuments(['machineIngress.rtsps.serviceClientReadsEnabled=true'], options);
  const providerName = 'machine-ingress-service-client-ca';
  assert.equal(find(baseline, 'SecretProviderClass', providerName), undefined);

  const config = find(documents, 'ConfigMap', 'machine-ingress-tcp-gateway-config');
  assert.match(config.data['haproxy.cfg'], /bind \*:8555 ssl crt \S+ ca-file \/run\/haproxy-rtsps\/client-ca\.pem verify required/);
  assert.deepEqual(find(documents, 'Service', 'machine-ingress-public').spec.ports,
    find(baseline, 'Service', 'machine-ingress-public').spec.ports);

  const deviceCa = find(documents, 'SecretProviderClass', 'machine-ingress-rtsps-secret-provider');
  assert.match(deviceCa.spec.parameters.secrets, /live-video-device-ca-cert/);
  const readerCa = find(documents, 'SecretProviderClass', providerName);
  const sources = yaml.load(readerCa.spec.parameters.secrets);
  assert.equal(sources.length, 1);
  assert.match(sources[0].resourceName, /-topology-service-client-ca-cert\/versions\//);
  assert.equal(sources[0].path, 'SERVICE_CLIENT_CA_CERT');

  const pod = find(documents, 'Deployment', 'machine-ingress-tcp-gateway').spec.template.spec;
  assert.equal(pod.serviceAccountName, 'mediamtx');
  assert.equal(pod.securityContext.fsGroup, 65532);
  const volume = pod.volumes.find((entry) => entry.name === 'service-client-ca');
  assert.equal(volume.csi.volumeAttributes.secretProviderClass, providerName);
  assert.equal(volume.csi.readOnly, true);
  const init = pod.initContainers[0];
  assert.equal(init.securityContext.runAsUser, pod.containers[0].securityContext.runAsUser);
  assert.deepEqual(init.volumeMounts.find((mount) => mount.name === volume.name), {
    name: volume.name, mountPath: '/run/secrets/veyviz/rtsps-client-ca', readOnly: true,
  });
  assert.ok(pod.containers.every((container) => container.volumeMounts.every((mount) => mount.name !== volume.name)));
  const script = init.command.at(-1);
  assert.match(script, /DEVICE_CA_CERT[\s\S]+SERVICE_CLIENT_CA_CERT[\s\S]+> \/run\/haproxy-rtsps\/client-ca\.pem\.tmp/);
  assert.match(script, /chmod 0400 \/run\/haproxy-rtsps\/server\.pem\.tmp \/run\/haproxy-rtsps\/client-ca\.pem\.tmp/);
  assert.match(script, /mv -f \/run\/haproxy-rtsps\/client-ca\.pem\.tmp \/run\/haproxy-rtsps\/client-ca\.pem/);

  const media = find(documents, 'ConfigMap', 'mediamtx-config');
  const mediaConfig = yaml.load(media.data['mediamtx.yml']);
  assert.equal(mediaConfig.authMethod, 'http');
  assert.match(mediaConfig.authHTTPAddress, /\/api\/internal\/rtsp-auth\/mediamtx$/);
  assert.ok(mediaConfig.authHTTPExclude.every(({ action }) => !['read', 'publish', 'playback'].includes(action)));
  assert.deepEqual(media, find(baseline, 'ConfigMap', 'mediamtx-config'));

  const tfvars = JSON.parse(fs.readFileSync('deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json', 'utf8'));
  const bindings = tfvars.secret_access_bindings;
  assert.ok(bindings['veyviz-staging-premium-cell-topology-service-client-ca-cert'].includes(pod.serviceAccountName));
  assert.ok(!bindings['veyviz-staging-premium-cell-topology-service-client-ca-private-key'].includes(pod.serviceAccountName));
});

test('published AI MQTT requires its isolated runner, exact proxy and CA inputs', () => {
  const documents = renderedDocuments([
    'aiClientMqtt.enabled=true',
    `images.mqtt-bridge.digest=sha256:${'a'.repeat(64)}`,
  ], { staging: true, all: true });
  const find = (source, kind, name) => source.find((document) => document.kind === kind && document.metadata?.name === name);
  const analyze = (source) => analyzeRenderedManifests(source.map((document) => yaml.dump(document)).join('---\n'));
  const ingress = find(documents, 'Service', 'machine-ingress-public');
  assert.ok(ingress.spec.ports.some((port) => port.name === 'mqtts' && port.port === 8883));
  assert.ok(ingress.spec.ports.some((port) => port.name === 'ai-mqtts' && port.port === 8885));
  assert.doesNotMatch(analyze(documents).issues.join('\n'), /unproven public listener|raw RTSP\/MQTT must not be exposed/);

  const mutations = [
    (source) => {
      const config = find(source, 'ConfigMap', 'machine-ingress-tcp-gateway-config').data;
      config['haproxy.cfg'] = config['haproxy.cfg'].replace('ai-client-mqtt.veyviz-staging.svc.cluster.local:8885', 'ai-client-mqtt.other.svc.cluster.local:8885');
    },
    (source) => {
      const provider = find(source, 'SecretProviderClass', 'ai-client-mqtt-server-credentials');
      provider.spec.parameters.secrets = provider.spec.parameters.secrets.replace('topology-service-client-ca-cert', 'live-video-device-ca-cert');
    },
    (source) => {
      const workload = find(source, 'Deployment', 'ai-client-mqtt');
      workload.spec.template.spec.containers[0].command = ['node', 'dist/index.js'];
    },
    (source) => {
      const policy = find(source, 'NetworkPolicy', 'ai-client-mqtt-boundary');
      delete policy.spec.ingress[0].from;
    },
  ];
  for (const mutate of mutations) {
    const unprotected = structuredClone(documents);
    mutate(unprotected);
    assert.match(analyze(unprotected).issues.join('\n'), /public AI MQTT 8885 lacks/);
  }
});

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

  const turnOnPrivateMode = renderFailure(['machineIngress.turnTcpProxy.enabled=true']);
  assert.match(turnOnPrivateMode, /turnTcpProxy\.enabled requires machineIngress\.mode=public-lb/);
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
  assert.equal(service.spec?.loadBalancerClass, 'networking.gke.io/l4-regional-external');
  assert.equal(service.spec?.loadBalancerIP, undefined);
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
  assert.equal(deployment.spec.template.metadata.labels['veyviz.io/service-pack'], undefined);

  const liveVideoPolicies = fs.readFileSync(
    'deploy/k8s/base/live-video/network-policy.yaml',
    'utf8',
  );
  for (const policyName of ['live-video-mediamtx-ingress', 'live-video-vernemq-ingress']) {
    const body = liveVideoPolicies.match(
      new RegExp(`name: ${policyName}[\\s\\S]*?(?=\\n---|$)`, 'u'),
    )?.[0];
    assert.match(
      body ?? '',
      /app\.kubernetes\.io\/name: machine-ingress-tcp-gateway/u,
      `${policyName} must explicitly admit the gateway without assigning its broad live-video policy identity`,
    );
  }

  const policy = documents.find((document) => document.kind === 'NetworkPolicy');
  assert.deepEqual(policy.spec.podSelector.matchLabels, {
    'app.kubernetes.io/name': 'machine-ingress-tcp-gateway',
    'app.kubernetes.io/part-of': 'veyviz-hub',
  });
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

// Both proofs above used to be searched for loosely: "verify required" anywhere
// in the HAProxy text, and "some listener sets REQUIRE_CERTIFICATE" anywhere in
// the VerneMQ ConfigMap. Neither said anything about the port actually published
// on the public address, so evidence that belonged to a different port let the
// public one through. These two are that hole, port by port.
test('mutual-TLS proofs are tied to the published port, not found anywhere in the render', () => {
  const publicService = [
    'apiVersion: v1',
    'kind: Service',
    'metadata:',
    '  name: machine-ingress-public',
    'spec:',
    '  type: LoadBalancer',
    '  ports:',
    '    - port: 8555',
    '      protocol: TCP',
    '    - port: 8883',
    '      protocol: TCP',
    '',
  ].join('\n');

  const gatewayConfig = (...lines) =>
    [
      'apiVersion: v1',
      'kind: ConfigMap',
      'metadata:',
      '  name: machine-ingress-tcp-gateway-config',
      'data:',
      '  haproxy.cfg: |',
      ...lines.map((line) => `    ${line}`),
      '',
    ].join('\n');

  const vernemq = (defaultRequire, internalRequire) =>
    [
      'apiVersion: v1',
      'kind: ConfigMap',
      'metadata:',
      '  name: vernemq-config',
      'data:',
      '  DOCKER_VERNEMQ_LISTENER__SSL__DEFAULT: 0.0.0.0:8883',
      `  DOCKER_VERNEMQ_LISTENER__SSL__DEFAULT__REQUIRE_CERTIFICATE: '${defaultRequire}'`,
      '  DOCKER_VERNEMQ_LISTENER__SSL__INTERNAL: 0.0.0.0:8884',
      `  DOCKER_VERNEMQ_LISTENER__SSL__INTERNAL__REQUIRE_CERTIFICATE: '${internalRequire}'`,
      '',
    ].join('\n');

  const verifiedBind =
    'bind *:8555 ssl crt /run/haproxy-rtsps/server.pem ca-file /ca/DEVICE_CA_CERT verify required';
  const upstreamVerifyLine =
    'server mediamtx mediamtx:8554 ssl verify required ca-file /run/internal-http-pki/internal-http-ca.crt';

  // Both listeners require certificates and the public bind verifies: accepted.
  const proven = analyzeRenderedManifests(
    [
      publicService,
      vernemq('on', 'on'),
      gatewayConfig('frontend rtsps_publish', verifiedBind),
    ].join('---\n'),
  );
  assert.doesNotMatch(proven.issues.join('\n'), /machine-ingress-public/);

  // The public 8555 bind is server-authenticated only. "verify required" is
  // still in the file -- on a backend line, where it authenticates MediaMTX to
  // HAProxy and admits nobody. That must not count as inbound client
  // verification for the published port.
  const verifyOnTheWrongLine = analyzeRenderedManifests(
    [
      publicService,
      vernemq('on', 'on'),
      gatewayConfig(
        'frontend rtsps_publish',
        'bind *:8555 ssl crt /run/haproxy-rtsps/server.pem',
        'backend mediamtx_rtsp',
        upstreamVerifyLine,
      ),
    ].join('---\n'),
  );
  assert.equal(verifyOnTheWrongLine.valid, false);
  assert.match(verifyOnTheWrongLine.issues.join('\n'), /no "bind \*:8555 .*verify required"/);

  // The internal 8884 listener requires certificates; the public 8883 one does
  // not. Anonymous MQTT from the internet, vouched for by a listener nothing on
  // the load balancer can reach.
  const wrongListenerVouches = analyzeRenderedManifests(
    [
      publicService,
      vernemq('off', 'on'),
      gatewayConfig('frontend rtsps_publish', verifiedBind),
    ].join('---\n'),
  );
  assert.equal(wrongListenerVouches.valid, false);
  assert.match(
    wrongListenerVouches.issues.join('\n'),
    /VerneMQ SSL listener serving 8883 does not set REQUIRE_CERTIFICATE/,
  );
});
