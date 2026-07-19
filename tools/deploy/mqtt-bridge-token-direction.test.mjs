import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(
  new URL('../../services/mqtt-bridge/src/index.ts', import.meta.url),
  'utf8',
);
const workload = readFileSync(
  new URL('../../deploy/k8s/base/live-video/mqtt-bridge/workload.yaml', import.meta.url),
  'utf8',
);

test('MQTT Bridge separates inbound caller auth from outbound live telemetry auth', () => {
  assert.match(
    source,
    /const INBOUND_INTERNAL_SERVICE_TOKEN =[\s\S]*MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN_FILE/,
  );
  assert.match(source, /headers\['x-internal-token'\]\) === INBOUND_INTERNAL_SERVICE_TOKEN/);
  assert.equal(
    [...source.matchAll(/'x-internal-token': INTERNAL_SERVICE_TOKEN/g)].length >= 2,
    true,
    'heartbeat and live-state calls must continue to use the live-video token',
  );
  assert.match(
    workload,
    /MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN_FILE[\s\S]*mqtt-bridge-callers\/INTERNAL_SERVICE_TOKEN/,
  );
  assert.match(workload, /INTERNAL_SERVICE_TOKEN_FILE[\s\S]*live-video\/INTERNAL_SERVICE_TOKEN/);
  assert.match(workload, /secretProviderClass: mqtt-bridge-inbound-secret-manager-placeholder/);
  assert.match(workload, /secretProviderClass: live-video-secret-manager-placeholder/);
  assert.match(
    source,
    /function hasValidStreamPolicyToken[\s\S]*x-internal-token[\s\S]*INTERNAL_SERVICE_TOKEN/,
  );
  assert.match(
    source,
    /url\.pathname === '\/bridge\/stream-policy'[\s\S]*if \(!hasValidStreamPolicyToken\(req\)\)/,
  );
});
