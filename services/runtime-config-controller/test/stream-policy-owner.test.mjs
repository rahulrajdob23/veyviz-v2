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
