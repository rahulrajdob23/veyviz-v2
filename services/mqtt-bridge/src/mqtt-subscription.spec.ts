import assert from 'node:assert/strict';
import { createServer, type Socket } from 'node:net';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import test from 'node:test';
import { readFileSync, mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import mqtt from 'mqtt';
import { BRIDGE_SUBSCRIPTION_OPTIONS, bridgeSubscriptionResult } from './mqtt-subscription';
const require = createRequire(import.meta.url);
const packet = createRequire(require.resolve('mqtt'))('mqtt-packet');
const topics = ['tenants/+/agents/+/heartbeats', 'tenants/+/agents/+/cameras/+/state'];
test('compiled entrypoint resolves subscription module under native Node ESM', () => {
  const entry = readFileSync(new URL('../dist/index.js', import.meta.url), 'utf8');
  const specifier = entry.match(/from ['"]([^'"]*mqtt-subscription[^'"]*)['"]/u)?.[1];
  assert.ok(specifier, 'Build the bridge before running its compiled-code check');
  const directory = mkdtempSync(join(tmpdir(), 'veyviz-mqtt-esm-'));
  try {
    writeFileSync(join(directory, 'package.json'), '{"type":"module"}');
    writeFileSync(
      join(directory, 'mqtt-subscription.js'),
      readFileSync(new URL('../dist/mqtt-subscription.js', import.meta.url)),
    );
    const target = new URL(specifier, pathToFileURL(join(directory, 'index.js')));
    execFileSync(
      process.execPath,
      ['--input-type=module', '-e', `await import(${JSON.stringify(target.href)})`],
      { stdio: 'pipe' },
    );
  } finally {
    for (const name of ['package.json', 'mqtt-subscription.js']) unlinkSync(join(directory, name));
    rmdirSync(directory);
  }
});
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
