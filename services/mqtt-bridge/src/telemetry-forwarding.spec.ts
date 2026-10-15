import assert from 'node:assert/strict';
import {
  buildHeartbeatForwardPayload,
  buildLiveHdControlPublish,
  buildLiveStateThrottleKey,
  buildLiveStateForwardPayload,
  buildTenantMqttUserProperties,
  FrameLiveStateForwarder,
  frameBroadcastReceipt,
  type LiveStateForwardPayload,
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

const receiptAt = 1_792_080_000_000;
const frameState = (at: number, tenantId = 'tenant-a'): LiveStateForwardPayload =>
  buildLiveStateForwardPayload({
    tenantId, agentId: 'shared-agent', cameraId: 'cam-01', status: 'online',
    deviceId: 'device-a', userPropertyDeviceId: 'device-a', originProducerPrincipal: 'producer-a',
    lastFrameAt: new Date(at).toISOString(),
  });

assert.equal(frameState(receiptAt).lastFrameAt, new Date(receiptAt).toISOString());
assert.equal('lastFrameAt' in buildLiveStateForwardPayload({
  tenantId: 'tenant-a', agentId: 'shared-agent', cameraId: 'cam-01', status: 'offline',
}), false, 'status-only forwarding must omit a frame receipt');
assert.equal('lastFrameAt' in buildHeartbeatForwardPayload({
  agentId: 'shared-agent', payload: { ts: receiptAt }, userProperties,
}), false, 'heartbeat time must never become a frame receipt');
assert.equal(frameBroadcastReceipt(receiptAt), receiptAt, 'replay preserves original ingress time');
for (const invalid of [undefined, null, 0, -1, NaN, Infinity, '1792080000000', 8_640_000_000_000_001]) {
  assert.equal(frameBroadcastReceipt(invalid), undefined, 'invalid replay must not invent arrival time');
}

async function frameForwardingCases() {
  const posted: LiveStateForwardPayload[] = [];
  const dropped: string[] = [];
  let allowed = true;
  let succeeds = true;
  let gateThrows = false;
  let errors = 0;
  let gateCalls = 0;
  const forwarder = new FrameLiveStateForwarder({
    intervalMs: 10_000,
    capacity: 2,
    canPost: async () => {
      gateCalls++;
      if (gateThrows) throw new Error('redis unavailable');
      return allowed;
    },
    post: async (payload) => { posted.push(payload); return succeeds; },
    onDrop: (_, reason) => { dropped.push(reason); },
    onError: () => { errors++; },
  });

  forwarder.record(frameState(receiptAt), receiptAt);
  await forwarder.flushDue(receiptAt);
  assert.equal(posted.length, 1);
  allowed = false;
  forwarder.record(frameState(receiptAt + 100), receiptAt + 100);
  await forwarder.flushDue(receiptAt + 100);
  for (let n = 200; n <= 500; n += 100) {
    forwarder.record(frameState(receiptAt + n), receiptAt + n);
  }
  forwarder.record(frameState(receiptAt + 50), receiptAt + 600);
  await forwarder.flushDue(receiptAt + 10_099);
  assert.equal(gateCalls, 2, 'frames inside gate interval coalesce without per-frame gate calls');
  allowed = true;
  await forwarder.flushDue(receiptAt + 10_100);
  assert.equal(posted.length, 2, 'final dirty frame flushes without another incoming frame');
  assert.equal(posted[1].lastFrameAt, new Date(receiptAt + 500).toISOString());
  assert.equal(posted[1].deviceId, 'device-a', 'coalescing retains authenticated device context');
  await forwarder.flushDue(receiptAt + 30_000);
  assert.equal(posted.length, 2, 'acknowledged receipt is not reposted');

  succeeds = false;
  forwarder.record(frameState(receiptAt + 40_000), receiptAt + 40_000);
  await forwarder.flushDue(receiptAt + 40_000);
  succeeds = true;
  await forwarder.flushDue(receiptAt + 49_999);
  assert.equal(posted.length, 3, 'failed post waits for bounded retry interval');
  await forwarder.flushDue(receiptAt + 50_000);
  assert.deepEqual(posted[3], posted[2], 'retry sends original receipt, never retry-clock time');

  gateThrows = true;
  forwarder.record(frameState(receiptAt + 60_000), receiptAt + 60_000);
  await forwarder.flushDue(receiptAt + 60_000);
  assert.equal(errors, 1);
  gateThrows = false;
  await forwarder.flushDue(receiptAt + 70_000);
  assert.equal(posted.at(-1)?.lastFrameAt, new Date(receiptAt + 60_000).toISOString(),
    'gate failure retains dirty receipt for later retry');

  allowed = false;
  forwarder.record(frameState(receiptAt + 80_000), receiptAt + 80_000);
  forwarder.record(frameState(receiptAt + 80_001, 'tenant-b'), receiptAt + 80_001);
  forwarder.record(frameState(receiptAt + 80_002, 'tenant-c'), receiptAt + 80_002);
  assert.deepEqual(dropped, ['capacity'], 'pending camera map has a bounded capacity');
  await forwarder.flushDue(receiptAt + 80_002);
  allowed = true;
  await forwarder.flushDue(receiptAt + 90_002);
  assert.deepEqual(posted.slice(-2).map((p) => p.tenantId), ['tenant-a', 'tenant-b'],
    'same camera labels in separate tenants keep separate pending receipts');

  allowed = false;
  forwarder.record(frameState(receiptAt + 100_000), receiptAt + 100_000);
  await forwarder.flushDue(receiptAt + 100_000);
  await forwarder.flushDue(receiptAt + 400_000);
  assert.deepEqual(dropped, ['capacity', 'expired'], 'failed dirty receipt has explicit five-minute lifetime');
  allowed = true;
  const before = posted.length;
  await forwarder.flushDue(receiptAt + 410_000);
  assert.equal(posted.length, before, 'expired receipt is not silently resurrected');
}

async function inFlightFrameCase() {
  const posted: LiveStateForwardPayload[] = [];
  let acknowledge!: (success: boolean) => void;
  const forwarder = new FrameLiveStateForwarder({
    intervalMs: 10_000, capacity: 2,
    canPost: async () => true,
    post: (payload) => {
      posted.push(payload);
      return new Promise<boolean>((resolve) => { acknowledge = resolve; });
    },
    onDrop: () => assert.fail('unexpected drop'),
    onError: () => assert.fail('unexpected error'),
  });
  forwarder.record(frameState(receiptAt), receiptAt);
  const firstFlush = forwarder.flushDue(receiptAt);
  await Promise.resolve();
  forwarder.record(frameState(receiptAt + 1), receiptAt + 1);
  await forwarder.flushDue(receiptAt + 10_000);
  assert.equal(posted.length, 1, 'one pending HTTP attempt per camera');
  acknowledge(true);
  await firstFlush;
  const trailingFlush = forwarder.flushDue(receiptAt + 10_000);
  await Promise.resolve();
  assert.equal(posted[1].lastFrameAt, new Date(receiptAt + 1).toISOString(),
    'an acknowledgement cannot clear a newer frame received during the HTTP request');
  acknowledge(true);
  await trailingFlush;
}

async function main() {
  await frameForwardingCases();
  await inFlightFrameCase();
}
void main().catch((error) => { console.error(error); process.exitCode = 1; });
