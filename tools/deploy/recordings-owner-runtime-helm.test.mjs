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
    for (const key of ['RECORDING_MEDIA_UPLOAD_BINDING_ID', 'RECORDING_MEDIA_UPLOAD_BINDING_REVISION']) assert.equal(config[key], '');
    for (const key of ['RECORDINGS_STORAGE_BINDINGS_JSON', 'ALERTS_STORAGE_BINDINGS_JSON', 'FORENSICS_STORAGE_BINDINGS_JSON']) assert.deepEqual(JSON.parse(core[key]), []);
    const alertProviderConfig = named('ConfigMap', 'alerts-service-config').data;
    assert.deepEqual(JSON.parse(alertProviderConfig.ALERTS_STORAGE_BINDINGS_JSON), []);
    for (const key of ['ALERT_MEDIA_UPLOAD_BINDING_ID', 'ALERT_MEDIA_UPLOAD_BINDING_REVISION']) assert.equal(alertProviderConfig[key], '');
    for (const owner of ['recordings-service', 'alerts-service', 'api-gateway-core']) assert.ok(named('Deployment', owner).spec.template.metadata.annotations['checksum.veyviz.com/provider-storage']);
    // Alerts private media is routed to this distinct Deployment/ConfigMap,
    // not api-gateway-core. Its alerts bundle constructs the real StorageService.
    const alertsGateway = named('ConfigMap', 'api-gateway-alerts-config').data;
    assert.equal(alertsGateway.API_GATEWAY_ROUTE_GROUPS, 'alerts');
    assert.deepEqual(JSON.parse(alertsGateway.ALERTS_STORAGE_BINDINGS_JSON), []);
    for (const key of ['RECORDINGS_STORAGE_BINDINGS_JSON', 'FORENSICS_STORAGE_BINDINGS_JSON',
      'RECORDING_MEDIA_UPLOAD_BINDING_ID', 'RECORDING_MEDIA_UPLOAD_BINDING_REVISION',
      'ALERT_MEDIA_UPLOAD_BINDING_ID', 'ALERT_MEDIA_UPLOAD_BINDING_REVISION']) assert.equal(alertsGateway[key], undefined);
    const alertsGatewayDeployment = named('Deployment', 'api-gateway-alerts');
    assert.deepEqual(alertsGatewayDeployment.spec.template.spec.containers[0].envFrom,
      [{ configMapRef: { name: 'api-gateway-alerts-config' } }]);
    assert.ok(alertsGatewayDeployment.spec.template.metadata.annotations['checksum.veyviz.com/provider-storage']);

    assert.equal(config.INTERNAL_SERVICE_CA_CERT_FILE, '/run/internal-http-pki/internal-http-ca.crt');
    const deployment = named('Deployment', 'recordings-service');
    assert.equal(deployment.spec.template.metadata.annotations['secrets.veyviz.com/mount-layout-version'], 'recordings-catalog-v1');
    const env = new Map(deployment.spec.template.spec.containers[0].env.map(entry => [entry.name, entry]));
    for (const key of ['IAM_INTERNAL_SERVICE_TOKEN', 'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN', 'ALERTS_INTERNAL_SERVICE_TOKEN']) {
      assert.equal(env.get(`${key}_FILE`)?.value, `/run/secrets/veyviz/${key}`);
      assert.equal(env.has(key), false);
    }
    assert.deepEqual(env.get('RTSP_PUBLISH_JWT_PUBLIC_KEY_PEM').valueFrom.configMapKeyRef,
      { key: 'publicKeyPem', name: 'stream-ticket-verification', optional: true });
    const objects = yaml.load(named('SecretProviderClass', 'recordings-service-secret-manager-placeholder').spec.parameters.secrets);
    const secret = key => objects.find(entry => entry.path === key).resourceName;
    const gateway = named('Deployment', 'api-gateway-core').spec.template.spec.containers[0];
    const gatewayEnv = new Map(gateway.env.map(entry => [entry.name, entry]));
    assert.equal(gatewayEnv.get('RECORDINGS_INTERNAL_SERVICE_TOKEN_FILE')?.value, '/run/secrets/veyviz/INTERNAL_SERVICE_TOKEN');
    assert.equal(gatewayEnv.has('RECORDINGS_INTERNAL_SERVICE_TOKEN'), false);
    const gatewayProvider = yaml.load(named('SecretProviderClass', 'api-gateway-core-secret-manager-owner-v2').spec.parameters.secrets);
    assert.equal(gatewayProvider.find(entry => entry.path === 'INTERNAL_SERVICE_TOKEN')?.resourceName, secret('INTERNAL_SERVICE_TOKEN'));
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
  test('Recordings ' + profile + ' transports exact owner registries and paired server upload selectors', () => {
    // Pure render fixtures; these strings designate no deployed resource.
    const bindings = owner => [{ id: 'fixture-' + owner, revision: 'r1', tenantId: 'fixture-tenant',
      owner, provider: 'gcs', bucketName: 'render-only-fixture-bucket' }];
    const expected = { recordings: bindings('recordings'), alerts: bindings('alerts'), forensics: bindings('forensics') };
    const args = ['template', 'recordings-contract', 'deploy/helm/veyviz-hub', '--namespace', 'veyviz-staging',
      '-f', 'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml', '--set', 'runtimeBundle.profile=' + profile,
      '--set-json', 'recordingsStorageBindings=' + JSON.stringify(expected.recordings),
      '--set-json', 'alertsStorageBindings=' + JSON.stringify(expected.alerts),
      '--set-json', 'forensicsStorageBindings=' + JSON.stringify(expected.forensics),
      '--set-string', 'recordingMediaUploadBinding.id=fixture-recordings', '--set-string', 'recordingMediaUploadBinding.revision=r1',
      '--set-string', 'alertMediaUploadBinding.id=fixture-alerts', '--set-string', 'alertMediaUploadBinding.revision=r1'];
    const documents = yaml.loadAll(execFileSync('helm', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })).filter(Boolean);
    const data = name => {
      const matches = documents.filter(doc => doc.kind === 'ConfigMap' && doc.metadata?.name === name);
      assert.equal(matches.length, 1); return matches[0].data;
    };
    const recording = data('recordings-service-config'), alerts = data('alerts-service-config'), core = data('api-gateway-core-config');
    const alertsGateway = data('api-gateway-alerts-config');
    assert.deepEqual(JSON.parse(alertsGateway.ALERTS_STORAGE_BINDINGS_JSON), expected.alerts);
    for (const key of ['RECORDINGS_STORAGE_BINDINGS_JSON', 'FORENSICS_STORAGE_BINDINGS_JSON',
      'RECORDING_MEDIA_UPLOAD_BINDING_ID', 'RECORDING_MEDIA_UPLOAD_BINDING_REVISION',
      'ALERT_MEDIA_UPLOAD_BINDING_ID', 'ALERT_MEDIA_UPLOAD_BINDING_REVISION']) assert.equal(alertsGateway[key], undefined);
    for (const [name, consumer] of [['recordings', recording], ['alerts', alerts]]) {
      assert.deepEqual(JSON.parse(consumer[name.toUpperCase() + '_STORAGE_BINDINGS_JSON']), expected[name]);
      assert.equal(consumer.FORENSICS_STORAGE_BINDINGS_JSON, undefined);
    }
    for (const name of ['recordings', 'alerts', 'forensics']) assert.deepEqual(JSON.parse(core[name.toUpperCase() + '_STORAGE_BINDINGS_JSON']), expected[name]);
    assert.equal(recording.RECORDING_MEDIA_UPLOAD_BINDING_ID, 'fixture-recordings'); assert.equal(recording.RECORDING_MEDIA_UPLOAD_BINDING_REVISION, 'r1');
    assert.equal(alerts.ALERT_MEDIA_UPLOAD_BINDING_ID, 'fixture-alerts'); assert.equal(alerts.ALERT_MEDIA_UPLOAD_BINDING_REVISION, 'r1');
    assert.equal(core.RECORDING_MEDIA_UPLOAD_BINDING_ID, undefined); assert.equal(core.ALERT_MEDIA_UPLOAD_BINDING_ID, undefined);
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
