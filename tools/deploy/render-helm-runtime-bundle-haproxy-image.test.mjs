import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import yaml from 'js-yaml';

import { filterRuntimeDocuments } from './render-helm-runtime-bundle.mjs';

test('topology HAProxy sidecar resolves through the Helm image catalog', () => {
  const deployment = yaml.load(
    fs.readFileSync('deploy/k8s/base/platform-core/topology-service/deployment.yaml', 'utf8'),
  );

  const [rewritten] = filterRuntimeDocuments([deployment]);
  const haproxy = rewritten.spec.template.spec.containers.find(
    (container) => container.name === 'iam-tls-client',
  );

  assert.ok(haproxy, 'topology-service must retain the HAProxy IAM TLS sidecar');
  assert.equal(
    haproxy.image,
    '{{ include "veyviz-hub.image" (dict "root" . "name" "haproxy" "default" "haproxy:3.1-alpine") }}',
  );
  assert.notEqual(haproxy.image, 'haproxy:3.1-alpine');
});
