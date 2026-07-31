import assert from 'node:assert/strict';
import test from 'node:test';
import { RuntimeConfigStreamPolicyPublisher } from '../dist/index.js';

class FakePipeline {
  calls = [];
  hset(...args) {
    this.calls.push(['hset', ...args]);
    return this;
  }
  sadd(...args) {
    this.calls.push(['sadd', ...args]);
    return this;
  }
  xadd(...args) {
    this.calls.push(['xadd', ...args]);
    return this;
  }
  async exec() {
    return this.calls.map(() => [null, 1]);
  }
}

test('stream-policy owner updates AI registry and publishes the versioned MQTT policy', async () => {
  const pipeline = new FakePipeline();
  const redis = { multi: () => pipeline, quit: async () => undefined };
  const requests = [];
  const publisher = new RuntimeConfigStreamPolicyPublisher(redis, {
    mqttBridgeBaseUrl: 'http://mqtt-bridge:4000',
    mqttBridgeToken: 'mqtt-owner-token',
    fetch: async (url, init) => {
      requests.push([url, init]);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
  });
  const record = {
    tenantId: 'tenant-a',
    cameraRecordId: 'camera-record-1',
    cameraId: 'cam-1',
    agentId: 'agent-1',
    sdEnabled: true,
    aiHdEnabled: true,
    version: 2,
    updatedAt: 1710000000000,
    updatedBy: 'admin-1',
  };

  await publisher.publish(record);

  assert.equal(pipeline.calls[0][0], 'hset');
  assert.equal(requests[0][0], 'http://mqtt-bridge:4000/bridge/stream-policy');
  assert.deepEqual(JSON.parse(requests[0][1].body), { ...record, reason: 'inventory_toggle' });
});

function fieldPairs(pairs) {
  return Object.fromEntries(
    pairs.reduce((acc, value, index) => {
      if (index % 2 === 0) acc.push([value, pairs[index + 1]]);
      return acc;
    }, []),
  );
}

function hsetFields(pipeline) {
  const [, , ...pairs] = pipeline.calls.find((call) => call[0] === 'hset');
  return fieldPairs(pairs);
}

// xadd carries the stream key and the '*' id before its field pairs.
function eventFields(pipeline) {
  const [, , , ...pairs] = pipeline.calls.find((call) => call[0] === 'xadd');
  return fieldPairs(pairs);
}

async function publishAndCapture(record) {
  const pipeline = new FakePipeline();
  const requests = [];
  const publisher = new RuntimeConfigStreamPolicyPublisher(
    { multi: () => pipeline, quit: async () => undefined },
    {
      mqttBridgeBaseUrl: 'http://mqtt-bridge:4000',
      mqttBridgeToken: 'mqtt-owner-token',
      fetch: async (url, init) => {
        requests.push([url, init]);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    },
  );
  await publisher.publish(record);
  return { fields: hsetFields(pipeline), pipeline, body: JSON.parse(requests[0][1].body) };
}

const directRecord = {
  tenantId: 'tenant-a',
  cameraRecordId: 'camera-record-1',
  cameraId: 'cam-1',
  agentId: 'agent-1',
  sdEnabled: true,
  aiHdEnabled: true,
  sdMode: 'always',
  aiHdDelivery: 'direct',
  aiHdAllowedPeers: ['100.101.1.7'],
  aiHdDirectAddress: '100.101.1.9:8554',
  version: 4,
  updatedAt: 1710000000000,
  updatedBy: 'admin-1',
};

test('a direct policy publishes an absolute aiHdUrl and blanks the dead cloud path', async () => {
  const { fields, body } = await publishAndCapture(directRecord);

  assert.equal(
    fields.aiHdUrl,
    'rtsp://100.101.1.9:8554/tenants/tenant-a/agents/agent-1/cam-1/hd_ai',
  );
  // The cloud sink stops in direct mode: a client that has not adopted aiHdUrl must
  // see no cloud feed rather than keep pulling a path nothing writes any more.
  assert.equal(fields.aiHdPath, '');
  assert.equal(fields.aiHdDelivery, 'direct');
  assert.equal(body.aiHdDelivery, 'direct');
  assert.deepEqual(body.aiHdAllowedPeers, ['100.101.1.7']);
  assert.equal(body.aiHdDirectAddress, '100.101.1.9:8554');
});

test('the ai:camera:events entry carries the delivery mode and the absolute url', async () => {
  const { pipeline } = await publishAndCapture(directRecord);
  const event = eventFields(pipeline);

  assert.equal(event.op, 'stream-policy');
  assert.equal(event.aiHdDelivery, 'direct');
  assert.equal(
    event.aiHdUrl,
    'rtsp://100.101.1.9:8554/tenants/tenant-a/agents/agent-1/cam-1/hd_ai',
  );
  // Direct blanks the cloud path in the event too: a consumer that only reads the
  // event stream, never the hash, must still see the path go empty on the switch to
  // direct, or it keeps routing to a cloud sink the connector has shut down.
  assert.equal(event.aiHdPath, '');
  assert.equal(event.version, '4');

  // A cloud entry must still carry every field, or a reader that consumed an
  // earlier direct event keeps that stale url and empty path as the camera's state.
  const cloud = await publishAndCapture({ ...directRecord, aiHdDelivery: 'cloud' });
  const cloudEvent = eventFields(cloud.pipeline);

  assert.equal(cloudEvent.aiHdDelivery, 'cloud');
  assert.equal(cloudEvent.aiHdUrl, '');
  assert.equal(cloudEvent.aiHdPath, 'tenants/tenant-a/agents/agent-1/cam-1/hd_ai');
});

test('a direct address without a port defaults to the direct listener port', async () => {
  const { fields } = await publishAndCapture({
    ...directRecord,
    aiHdDirectAddress: '100.101.1.9',
  });

  // 8555 is the connector's tailnet direct listener. The first version of this test
  // pinned 8554, which on the connector is the loopback-only relay: the URL looked
  // right and could never carry a frame off the box.
  assert.equal(
    fields.aiHdUrl,
    'rtsp://100.101.1.9:8555/tenants/tenant-a/agents/agent-1/cam-1/hd_ai',
  );
});

test('a direct policy with no usable address publishes no feed at all, not the dead cloud path', async () => {
  const { fields } = await publishAndCapture({
    ...directRecord,
    aiHdDirectAddress: undefined,
  });

  // The connector kills the cloud sink the moment delivery is direct, so writing the
  // cloud path here would hand the AI client an address that silently never carries
  // frames. No feed is the honest state until the operator supplies the address.
  assert.equal(fields.aiHdPath, '');
  assert.equal(fields.aiHdUrl, '');
  assert.equal(fields.aiHdDelivery, 'direct');
});

test('a legacy record with no delivery fields stays on the cloud path and adds no keys to the bridge body', async () => {
  const legacy = {
    tenantId: 'tenant-a',
    cameraRecordId: 'camera-record-1',
    cameraId: 'cam-1',
    agentId: 'agent-1',
    sdEnabled: true,
    aiHdEnabled: true,
    version: 2,
    updatedAt: 1710000000000,
    updatedBy: 'admin-1',
  };
  const { fields, body } = await publishAndCapture(legacy);

  assert.equal(fields.aiHdPath, 'tenants/tenant-a/agents/agent-1/cam-1/hd_ai');
  assert.equal(fields.aiHdUrl, '');
  assert.equal(fields.aiHdDelivery, 'cloud');
  assert.deepEqual(body, { ...legacy, reason: 'inventory_toggle' });
});

test('a disabled direct policy blanks both the cloud path and the direct url', async () => {
  const { fields } = await publishAndCapture({ ...directRecord, aiHdEnabled: false });

  assert.equal(fields.aiHdPath, '');
  assert.equal(fields.aiHdUrl, '');
});

test('a record carrying its own reason publishes that reason instead of the operator default', async () => {
  const requests = [];
  const publisher = new RuntimeConfigStreamPolicyPublisher(
    { multi: () => new FakePipeline(), quit: async () => undefined },
    {
      mqttBridgeBaseUrl: 'http://mqtt-bridge:4000',
      mqttBridgeToken: 'mqtt-owner-token',
      fetch: async (url, init) => {
        requests.push([url, init]);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    },
  );

  await publisher.publish({
    tenantId: 'tenant-a',
    cameraRecordId: 'camera-record-1',
    cameraId: 'cam-1',
    agentId: 'agent-1',
    sdEnabled: false,
    aiHdEnabled: true,
    sdMode: 'on_demand',
    reason: 'sd_demand',
    version: 3,
    updatedAt: 1710000000000,
    updatedBy: 'sd-demand-controller',
  });

  // Demand transitions must be distinguishable from operator toggles in the
  // retained payload the connector logs.
  assert.equal(JSON.parse(requests[0][1].body).reason, 'sd_demand');
});
