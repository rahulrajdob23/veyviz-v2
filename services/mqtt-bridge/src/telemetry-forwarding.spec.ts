import assert from 'node:assert/strict';
import {
  buildHeartbeatForwardPayload,
  buildLiveHdControlPublish,
  buildLiveStateThrottleKey,
  buildLiveStateForwardPayload,
  buildTenantMqttUserProperties,
  requireTelemetryTenantId,
  normalizeHubLiveStatus,
} from './telemetry-forwarding';

assert.equal(normalizeHubLiveStatus('idle'), 'online', 'intentional idle is reachable');
assert.equal(normalizeHubLiveStatus('offline'), 'offline', 'canonical offline must survive forwarding');
assert.equal(normalizeHubLiveStatus('degraded'), 'degraded');
assert.equal(normalizeHubLiveStatus('unknown'), 'degraded', 'unknown is not evidence of health');
assert.equal(normalizeHubLiveStatus(undefined), 'degraded');

const userProperties = {
  tenantId: 'pukalakkatt-builders',
  deviceId: 'test',
  producerPrincipal: 'test',
};

assert.deepEqual(buildHeartbeatForwardPayload({agentId: 'agent', userProperties,
  payload: {connectorCapabilities: {sdCloudPolicy: 1, viewerPeer: 1}}}).connectorCapabilities,
  {sdCloudPolicy: 1, viewerPeer: 1});

assert.equal(
  requireTelemetryTenantId(userProperties, 'heartbeat'),
  'pukalakkatt-builders',
  'machine telemetry tenantId must be read from MQTT user properties',
);

assert.deepEqual(
  buildHeartbeatForwardPayload({
    agentId: 'pukalakkatt-builders-edappally',
    payload: {
      id: 'hb-1',
      ts: 1782221723847,
      live: { camerasOnline: 1, status: 'online' },
    },
    userProperties,
  }),
  {
    tenantId: 'pukalakkatt-builders',
    id: 'hb-1',
    agentId: 'pukalakkatt-builders-edappally',
    ts: 1782221723847,
    deviceId: 'test',
    userPropertyDeviceId: 'test',
    originProducerPrincipal: 'test',
    live: { camerasOnline: 1, status: 'online' },
  },
  'heartbeat forwarded to API Gateway must carry the source tenantId',
);

assert.deepEqual(
  buildLiveStateForwardPayload({
    tenantId: 'pukalakkatt-builders',
    agentId: 'pukalakkatt-builders-edappally',
    cameraId: 'cam-01',
    status: 'online',
    fps: 8,
    alertsInLastMin: 0,
    deviceId: 'test',
    userPropertyDeviceId: 'test',
    originProducerPrincipal: 'test',
  }),
  {
    tenantId: 'pukalakkatt-builders',
    agentId: 'pukalakkatt-builders-edappally',
    cameraId: 'cam-01',
    status: 'online',
    fps: 8,
    alertsInLastMin: 0,
    deviceId: 'test',
    userPropertyDeviceId: 'test',
    originProducerPrincipal: 'test',
    streamRuntime: undefined,
  },
  'live-state forwarded to API Gateway must carry the source tenantId',
);

assert.throws(
  () => requireTelemetryTenantId({}, 'heartbeat'),
  /tenantId is required/,
  'machine telemetry without tenantId must fail closed instead of falling back to default tenant',
);

assert.equal(
  buildLiveStateThrottleKey({
    prefix: 'mqtt-bridge:live-state:last-post',
    tenantId: 'kgf-studio',
    agentId: 'shared-agent',
    cameraId: 'cam-01',
    kind: 'state',
  }),
  'mqtt-bridge:live-state:last-post:kgf-studio:state:shared-agent:cam-01',
  'live-state throttling must include tenantId so one tenant cannot suppress another tenant',
);

assert.notEqual(
  buildLiveStateThrottleKey({
    prefix: 'mqtt-bridge:live-state:last-post',
    tenantId: 'kgf-studio',
    agentId: 'shared-agent',
    cameraId: 'cam-01',
    kind: 'state',
  }),
  buildLiveStateThrottleKey({
    prefix: 'mqtt-bridge:live-state:last-post',
    tenantId: 'pukalakkatt-builders',
    agentId: 'shared-agent',
    cameraId: 'cam-01',
    kind: 'state',
  }),
  'same agent/camera labels in different tenants must not share MQTT bridge live-state keys',
);

assert.deepEqual(
  buildTenantMqttUserProperties('pukalakkatt-builders'),
  { tenantId: 'pukalakkatt-builders' },
  'bridge-published MQTT commands must carry tenantId in MQTT v5 user properties',
);

assert.deepEqual(
  buildLiveHdControlPublish(
    {
      tenantId: 'pukalakkatt-builders',
      agentId: 'pukalakkatt-builders-edappally',
      camId: 'cam-01',
      hd_forward: true,
      ttl_sec: 30,
      reason: 'operator_hd_request',
    },
    1782230000000,
  ),
  {
    tenantId: 'pukalakkatt-builders',
    topic:
      'tenants/pukalakkatt-builders/agents/pukalakkatt-builders-edappally/cameras/cam-01/control',
    message: {
      hd_forward: true,
      reason: 'operator_hd_request',
      ts: 1782230000000,
      ttl_sec: 30,
    },
    mqttUserProperties: { tenantId: 'pukalakkatt-builders' },
  },
  'HD control publish must preserve tenantId and support connector-compatible camId/hd_forward fields',
);

assert.throws(
  () =>
    buildLiveHdControlPublish({
      tenantId: '',
      agentId: 'pukalakkatt-builders-edappally',
      cameraId: 'cam-01',
      hdForward: true,
    }),
  /tenantId is required/,
  'HD control publish must fail closed without tenantId',
);
