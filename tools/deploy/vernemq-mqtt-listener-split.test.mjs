import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

test('VerneMQ exposes cert-bound connector MQTT separately from internal service MQTT', () => {
  const vernemq = read('deploy/k8s/base/live-video/vernemq/workload.yaml');

  assert.match(vernemq, /DOCKER_VERNEMQ_LISTENER__SSL__DEFAULT: 0\.0\.0\.0:8883/);
  assert.match(vernemq, /DOCKER_VERNEMQ_LISTENER__SSL__DEFAULT__USE_IDENTITY_AS_USERNAME: 'on'/);
  assert.match(vernemq, /DOCKER_VERNEMQ_LISTENER__SSL__INTERNAL: 0\.0\.0\.0:8884/);
  assert.match(vernemq, /DOCKER_VERNEMQ_LISTENER__SSL__INTERNAL__USE_IDENTITY_AS_USERNAME: 'off'/);
  assert.match(vernemq, /name: mqtts-internal\s+containerPort: 8884/);
  assert.match(vernemq, /name: mqtts-internal\s+port: 8884\s+targetPort: mqtts-internal/);
});

test('internal MQTT clients use the internal listener while machine ingress remains stable', () => {
  for (const workload of [
    'deploy/k8s/base/live-video/mqtt-bridge/workload.yaml',
    'deploy/k8s/base/live-video/cloud-processor/workload.yaml',
    'deploy/k8s/base/live-video/signaling/workload.yaml',
  ]) {
    assert.match(read(workload), /MQTT_URL: mqtts:\/\/vernemq:8884/, workload);
  }

  const machineIngress = read('deploy/helm/veyviz-hub/templates/machine-ingress-tailscale.yaml');
  assert.match(machineIngress, /bind \*:8883/);
  assert.match(
    machineIngress,
    /server vernemq vernemq\.\{\{ \.Release\.Namespace \}\}\.svc\.cluster\.local:8883 check/,
  );
  assert.doesNotMatch(machineIngress, /bind \*:8884/);
});
