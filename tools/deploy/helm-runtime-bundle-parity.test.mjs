import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = (file) => fs.readFileSync(file, 'utf8');

test('canonical Kustomize owns the complete high-risk owner secret contracts', () => {
  const platform = read(
    'deploy/k8s/base/security/secret-delivery/secret-provider-class-placeholders.yaml',
  );
  const alerts = read('deploy/k8s/base/alerts/secret-provider-class-placeholders.yaml');
  const liveVideo = read('deploy/k8s/base/live-video/secret-provider-class-placeholders.yaml');
  const runtimeConfig = read(
    'deploy/k8s/base/runtime-config-controller/secret-provider-class.yaml',
  );
  const allSources = [platform, alerts, liveVideo, runtimeConfig].join('\n');

  for (const sourceName of [
    'api-gateway-alerts-secret-manager-placeholder',
    'api-gateway-core-secret-manager-placeholder',
    'device-identity-service-secret-manager-placeholder',
    'runtime-config-controller-secret-manager',
    'signaling-owner-secret-manager-placeholder',
    'topology-service-secret-manager-placeholder',
  ]) {
    assert.match(allSources, new RegExp(`name: ${sourceName}`));
  }

  for (const secretPath of [
    'IAM_INTERNAL_SERVICE_TOKEN',
    'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN',
    'LIVE_VIDEO_INTERNAL_SERVICE_TOKEN',
    'REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN',
    'RUNTIME_CONFIG_INTERNAL_SERVICE_TOKEN',
    'SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN',
    'AI_REDIS_URL',
    'MQTT_BRIDGE_INTERNAL_TOKEN',
  ]) {
    assert.match(allSources, new RegExp(`path: "${secretPath}"`));
  }
});

test('parity inventory classifies all retained drift without weakening exact enforcement', () => {
  const audit = read('tools/deploy/audit-helm-runtime-bundle-parity.mjs');
  assert.match(audit, /classificationVersion: 1/);
  assert.match(audit, /committed bundles remain authoritative until exact parity/);
  assert.match(audit, /if \(enforce && !exactMatch\)/);
  assert.match(audit, /canonical-kustomize-workload-drift/);
  assert.match(audit, /canonical-kustomize-network-rbac-service-drift/);
  assert.match(audit, /canonical-kustomize-secret-contract-drift/);
  assert.match(audit, /canonical-kustomize-runtime-config-drift/);
  assert.match(audit, /canonical-kustomize-workload-identity-drift/);
  assert.match(audit, /unclassified.length > 0/);
});
