import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import yaml from 'js-yaml';
import { filterRuntimeDocuments, renderBundle } from './render-helm-runtime-bundle.mjs';

const consumers = ['api-gateway-alerts', 'api-gateway-core', 'mqtt-bridge', 'signaling', 'web'];
const annotation = 'checksum.veyviz.com/viewer-delivery-policy';
const expression = '{{ .Values.runtime.viewerDeliveryPolicy | default "" | sha256sum }}';

function fixtures(policy) {
  return [...consumers, 'unrelated-consumer'].flatMap((name) => [
    { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: `${name}-config` }, data: {
      RETAINED: 'yes', ...(policy === undefined ? {} : { LIVE_VIEWER_DELIVERY_POLICY: policy }),
    } },
    { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name }, spec: { template: { spec: {
      containers: [{ name, image: 'bluenviron/mediamtx:1.15.5', envFrom: [{ configMapRef: { name: `${name}-config` } }] }],
    } } } },
  ]);
}
function deployment(documents, name) {
  return documents.find((d) => d.kind === 'Deployment' && d.metadata.name === name);
}

test('viewer policy keeps exactly five static ConfigMap checksums identical to their pre-policy bodies', () => {
  const baseline = filterRuntimeDocuments(fixtures());
  for (const policy of ['<live-viewer-delivery-policy>', '{"revision":9}']) {
    const next = filterRuntimeDocuments(fixtures(policy));
    for (const name of consumers) {
      const before = deployment(baseline, name).spec.template.metadata.annotations;
      const after = deployment(next, name).spec.template.metadata.annotations;
      assert.equal(after[`checksum.veyviz.com/configmap-${name}-config`], before[`checksum.veyviz.com/configmap-${name}-config`]);
      assert.equal(after[annotation], expression);
    }
    const unrelated = deployment(next, 'unrelated-consumer').spec.template.metadata.annotations;
    assert.equal(unrelated[annotation], undefined);
    assert.notEqual(unrelated['checksum.veyviz.com/configmap-unrelated-consumer-config'],
      deployment(baseline, 'unrelated-consumer').spec.template.metadata.annotations['checksum.veyviz.com/configmap-unrelated-consumer-config']);
  }
});

test('viewer policy exclusion preserves hashing of every other ConfigMap field', () => {
  const original = filterRuntimeDocuments(fixtures('<live-viewer-delivery-policy>'));
  const changed = fixtures('<live-viewer-delivery-policy>');
  changed.find((d) => d.kind === 'ConfigMap' && d.metadata.name === 'web-config').data.RETAINED = 'different';
  const next = filterRuntimeDocuments(changed);
  assert.notEqual(deployment(original, 'web').spec.template.metadata.annotations['checksum.veyviz.com/configmap-web-config'],
    deployment(next, 'web').spec.template.metadata.annotations['checksum.veyviz.com/configmap-web-config']);
});

test('runtime bundle emits exactly five dedicated policy-value checksum expressions', () => {
  const paths = [
    'deploy/k8s/base/alerts/api-gateway-alerts/configmap.yaml',
    'deploy/k8s/base/alerts/api-gateway-alerts/deployment.yaml',
    'deploy/k8s/base/platform-core/api-gateway-core/configmap.yaml',
    'deploy/k8s/base/platform-core/api-gateway-core/deployment.yaml',
    'deploy/k8s/base/platform-core/web/configmap.yaml',
    'deploy/k8s/base/platform-core/web/deployment.yaml',
    'deploy/k8s/base/live-video/signaling/workload.yaml',
    'deploy/k8s/base/live-video/mqtt-bridge/workload.yaml',
  ];
  // Kustomize supplies canonical key order to the renderer. Use the real
  // workload resource and provider bindings instead of a partial container.
  const canonical = (value) => Array.isArray(value) ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]))
      : value;
  const documents = paths.flatMap((path) => yaml.loadAll(fs.readFileSync(path, 'utf8')).filter(Boolean));
  assert.deepEqual(documents.filter((d) => d.kind === 'Deployment').map((d) => d.metadata.name).sort(), [...consumers].sort());
  const bundle = renderBundle(filterRuntimeDocuments(documents.map(canonical)));
  const line = `        ${annotation}: '${expression}'`;
  assert.equal(bundle.split(line).length - 1, 5);
});
