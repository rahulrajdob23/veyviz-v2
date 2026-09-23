import assert from 'node:assert/strict';
import { createServer, type Socket } from 'node:net';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import test from 'node:test';
import mqtt from 'mqtt';
import { BRIDGE_SUBSCRIPTION_OPTIONS, bridgeSubscriptionResult } from './mqtt-subscription';
const require = createRequire(import.meta.url);
const packet = createRequire(require.resolve('mqtt'))('mqtt-packet');
const topics = ['tenants/+/agents/+/heartbeats', 'tenants/+/agents/+/cameras/+/state'];
async function broker() {
  const sockets = new Set<Socket>();
  let connections = 0;
  let subscriptions = 0;
  let codes = [0, 0];
  let hold = false;
  const pending: Array<() => void> = [];
  const server = createServer((socket) => {
    sockets.add(socket);
    connections++;
    socket.on('close', () => sockets.delete(socket));
    const parser = packet.parser({ protocolVersion: 5 });
    socket.on('data', (data) => parser.parse(data));
    parser.on('packet', (p: { cmd: string; messageId?: number }) => {
      if (p.cmd === 'connect')
        socket.write(
          packet.generate(
            { cmd: 'connack', reasonCode: 0, sessionPresent: false },
            { protocolVersion: 5 },
          ),
        );
      if (p.cmd === 'subscribe') {
        subscriptions++;
        const ack = () =>
          socket.write(
            packet.generate(
              { cmd: 'suback', messageId: p.messageId, granted: codes },
              { protocolVersion: 5 },
            ),
          );
        if (hold) pending.push(ack);
        else ack();
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const client = mqtt.connect(`mqtt://127.0.0.1:${(server.address() as { port: number }).port}`, {
    ...BRIDGE_SUBSCRIPTION_OPTIONS,
    protocolVersion: 5,
    reconnectPeriod: 30,
    connectTimeout: 1000,
    keepalive: 0,
  });
  client.on('error', () => {});
  await once(client, 'connect');
  return {
    client,
    pending,
    hold(value: boolean) {
      hold = value;
    },
    codes(value: number[]) {
      codes = value;
    },
    get subscriptions() {
      return subscriptions;
    },
    get connections() {
      return connections;
    },
    disconnect() {
      for (const socket of sockets) socket.destroy();
    },
    async close() {
      await new Promise<void>((resolve) => client.end(true, {}, () => resolve()));
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
const subscribe = (client: mqtt.MqttClient) =>
  new Promise<{ error: Error | null; ready: boolean }>((resolve) =>
    client.subscribe(topics, (error, granted) =>
      resolve({ error, ready: !error && bridgeSubscriptionResult(topics, granted).ready }),
    ),
  );
test('empty, missing and every MQTT5 failure code remain unready', () => {
  assert.equal(bridgeSubscriptionResult(topics, []).ready, false);
  assert.equal(bridgeSubscriptionResult(topics, [{ topic: topics[0], qos: 0 }]).ready, false);
  for (const qos of [128, 135, 143, 145, 151, 158, 161, 162])
    assert.equal(
      bridgeSubscriptionResult(
        topics,
        topics.map((topic) => ({ topic, qos })),
      ).ready,
      false,
    );
});
test(
  'actual mqtt.js repeated subscribe and reconnect require fresh wire SUBACK',
  { timeout: 8000 },
  async () => {
    const b = await broker();
    try {
      assert.equal((await subscribe(b.client)).ready, true);
      assert.equal(b.subscriptions, 1);
      b.hold(true);
      let completed = false;
      const second = subscribe(b.client).then((result) => {
        completed = true;
        return result;
      });
      while (!b.pending.length) await new Promise((resolve) => setTimeout(resolve, 5));
      assert.equal(b.subscriptions, 2);
      assert.equal(completed, false);
      b.pending.shift()!();
      assert.equal((await second).ready, true);
      b.hold(false);
      const reconnect = once(b.client, 'connect');
      b.disconnect();
      await reconnect;
      assert.equal(b.connections, 2);
      assert.equal(b.subscriptions, 2, 'auto-resubscribe must not race manual readiness');
      assert.equal((await subscribe(b.client)).ready, true);
      assert.equal(b.subscriptions, 3);
    } finally {
      await b.close();
    }
  },
);
test(
  'actual broker ACL rejection stays unready and retry sends new SUBSCRIBE',
  { timeout: 8000 },
  async () => {
    const b = await broker();
    try {
      b.codes([0, 135]);
      const rejected = await subscribe(b.client);
      assert.ok(rejected.error);
      assert.equal(rejected.ready, false);
      b.codes([0, 0]);
      assert.equal((await subscribe(b.client)).ready, true);
      assert.equal(b.subscriptions, 2);
    } finally {
      await b.close();
    }
  },
);
