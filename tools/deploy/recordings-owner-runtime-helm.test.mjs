import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import yaml from 'js-yaml';

for (const profile of ['default', 'cost-cell']) {
  test(`Recordings ${profile} wires existing owner credentials, transport and default-safe configuration`, () => {
    const documents = yaml.loadAll(execFileSync('helm', ['template', 'recordings-contract', 'deploy/helm/veyviz-hub',
      '--namespace', 'veyviz-staging', '-f', 'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml',
      '--set', `runtimeBundle.profile=${profile}`], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })).filter(Boolean);
    const named = (kind, name) => {
      const matches = documents.filter(document => document.kind === kind && document.metadata?.name === name);
      assert.equal(matches.length, 1, `${kind}/${name}`);
      return matches[0];
    };
    const config = named('ConfigMap', 'recordings-service-config').data;
    const core = named('ConfigMap', 'api-gateway-core-config').data;
    for (const [owner, host, port] of [['ALERTS', 'alerts-service', '7001'], ['IAM', 'iam-service', '7013'],
      ['DEVICE_IDENTITY', 'device-identity-service', '7012'], ['TENANCY', 'tenancy-service', '7015'], ['TOPOLOGY', 'topology-service', '7001']]) {
      assert.equal(config[`${owner}_SERVICE_HOST`], host);
      assert.equal(config[`${owner}_SERVICE_PORT`], port);
    }
    assert.equal(config.ALERTS_SERVICE_TLS_ENABLED, named('ConfigMap', 'alerts-service-config').data.ALERTS_SERVICE_TLS_ENABLED);
    for (const owner of ['IAM', 'DEVICE_IDENTITY', 'TENANCY', 'TOPOLOGY']) assert.equal(config[`${owner}_SERVICE_TLS_ENABLED`], 'true');
    assert.equal(config.RTSP_PUBLISH_JWT_ISSUER, core.RTSP_PUBLISH_JWT_ISSUER);
    const signaling = named('ConfigMap', 'signaling-config').data;
    assert.equal(signaling.RTSP_PUBLISH_JWT_ISSUER, core.RTSP_PUBLISH_JWT_ISSUER);
    assert.equal(new URL(signaling.API_GATEWAY_BASE).protocol, 'https:');
    assert.equal(new URL(signaling.API_GATEWAY_BASE).host, 'staging.veyviz.com');
    assert.equal(signaling.NODE_EXTRA_CA_CERTS, '/run/gateway-authority-ca/node-extra-ca-bundle.crt');
    const signalingPod = named('Deployment', 'signaling').spec.template.spec;
    assert.deepEqual(signalingPod.volumes.find(volume => volume.name === 'gateway-authority-ca').secret.items,
      [{ key: 'node-extra-ca-bundle.crt', path: 'node-extra-ca-bundle.crt' }]);
    assert.equal(signalingPod.containers[0].env.find(entry => entry.name === 'TURN_STATIC_AUTH_SECRET_FILE').value,
      '/run/secrets/veyviz/live-video/TURN_STATIC_AUTH_SECRET');
    assert.match(named('ConfigMap', 'stream-ticket-verification').data.publicKeyPem, /^-----BEGIN PUBLIC KEY-----/);
    assert.equal(config.RECORDING_RETENTION_WORKER_ENABLED, 'false');
    assert.deepEqual(JSON.parse(config.RECORDINGS_STORAGE_BINDINGS_JSON), []);
    assert.equal(config.INTERNAL_SERVICE_CA_CERT_FILE, '/run/internal-http-pki/internal-http-ca.crt');
    const deployment = named('Deployment', 'recordings-service');
    const env = new Map(deployment.spec.template.spec.containers[0].env.map(entry => [entry.name, entry]));
    for (const key of ['IAM_INTERNAL_SERVICE_TOKEN', 'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN', 'ALERTS_INTERNAL_SERVICE_TOKEN']) {
      assert.equal(env.get(`${key}_FILE`)?.value, `/run/secrets/veyviz/${key}`);
      assert.equal(env.has(key), false);
    }
    assert.deepEqual(env.get('RTSP_PUBLISH_JWT_PUBLIC_KEY_PEM').valueFrom.configMapKeyRef,
      { key: 'publicKeyPem', name: 'stream-ticket-verification', optional: true });
    const objects = yaml.load(named('SecretProviderClass', 'recordings-service-secret-manager-placeholder').spec.parameters.secrets);
    const secret = key => objects.find(entry => entry.path === key).resourceName;
    assert.match(secret('IAM_INTERNAL_SERVICE_TOKEN'), /-iam-internal-service-token\/versions\//);
    assert.match(secret('DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN'), /-device-identity-internal-service-token\/versions\//);
    assert.equal(secret('ALERTS_INTERNAL_SERVICE_TOKEN'), secret('INTERNAL_SERVICE_TOKEN'));
    const alertConfig = named('ConfigMap', 'alerts-service-config').data;
    assert.equal(alertConfig.TENANCY_SERVICE_HOST, 'tenancy-service');
    assert.equal(alertConfig.TENANCY_SERVICE_PORT, '7015');
    assert.equal(alertConfig.TENANCY_SERVICE_TLS_ENABLED, 'true');
    for (const [owner, service, port] of [['topology', 'topology-service', 7001], ['tenancy', 'tenancy-service', 7015]]) {
      const rule = named('NetworkPolicy', `alerts-media-owner-read-${owner}`).spec;
      assert.equal(rule.podSelector.matchLabels['app.kubernetes.io/name'], service);
      assert.deepEqual(rule.policyTypes, ['Ingress']);
      assert.deepEqual(rule.ingress, [{ from: [{ podSelector: { matchLabels: {
        'app.kubernetes.io/name': 'alerts-service', 'app.kubernetes.io/part-of': 'veyviz-hub', 'veyviz.io/service-pack': 'alerts',
      } } }], ports: [{ port, protocol: 'TCP' }] }]);
    }
    const tenancyEnv = named('Deployment', 'tenancy-service').spec.template.spec.containers[0].env;
    assert.deepEqual(tenancyEnv.find(entry => entry.name === 'PLATFORM_OPERATOR_REALM').valueFrom.configMapKeyRef,
      { key: 'realm', name: 'platform-operator-realm', optional: true });
    for (const [owner, service, port] of [['alerts', 'alerts-service', 7001], ['iam', 'iam-service', 7013],
      ['device-identity', 'device-identity-service', 7012], ['topology', 'topology-service', 7001], ['tenancy', 'tenancy-service', 7015]]) {
      const policy = named('NetworkPolicy', `recordings-owner-read-${owner}`).spec;
      assert.equal(policy.podSelector.matchLabels['app.kubernetes.io/name'], service);
      assert.deepEqual(policy.policyTypes, ['Ingress']);
      assert.deepEqual(policy.ingress, [{ from: [{ podSelector: { matchLabels: {
        'app.kubernetes.io/name': 'recordings-service', 'app.kubernetes.io/part-of': 'veyviz-hub', 'veyviz.io/service-pack': 'recordings',
      } } }], ports: [{ port, protocol: 'TCP' }] }]);
    }
    assert.ok(deployment.spec.template.metadata.annotations['checksum.veyviz.com/recording-actions']);
  });
}

test('new CSI readers add only existing secret references and retain existing private signer ownership', () => {
  const inputs = JSON.parse(fs.readFileSync('deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json', 'utf8'));
  for (const suffix of ['iam-internal-service-token', 'device-identity-internal-service-token']) {
    const name = `veyviz-staging-premium-cell-${suffix}`;
    assert.ok(inputs.secret_names.includes(name));
    assert.ok(inputs.secret_access_bindings[name].includes('recordings-service'));
  }
  assert.deepEqual(inputs.secret_access_bindings['veyviz-staging-premium-cell-api-rtsp-publish-jwt-private-key'], ['api-gateway-core', 'signaling']);
});
