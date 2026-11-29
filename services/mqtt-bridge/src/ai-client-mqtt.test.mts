import assert from 'node:assert/strict';
import { createHash, X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import mqtt from 'mqtt';
import { aiClientDeliveryTopic } from '@veyviz/contracts';
import { createAiClientMqtt } from './ai-client-mqtt.mjs';

test('native MQTT enforces the TLS leaf, topic, and connected revocation', { timeout: 15000 }, async () => {
  const fixtures = process.env.AI_CLIENT_MQTT_TEST_CERT_ROOT;
  assert.ok(fixtures, 'The Cloud Build TLS fixture must be generated before this test');
  const read = (name: string) => readFileSync(join(fixtures, `${name}.pem`));
  const ca = read('ca');
  const clientCert = read('client');
  const peer = { tenantId: 'tenant-a', serviceClientId: 'ai-a',
    certificateFingerprint: createHash('sha256').update(new X509Certificate(clientCert).raw).digest('hex') };
  const route = { tenantId: peer.tenantId, serviceClientId: peer.serviceClientId, family: 'topology' as const,
    scopeRef: 'camera-a', routeVersion: 1 };
  const topic = aiClientDeliveryTopic(route);
  const mqttClientId = 'verified-ai-client';
  let revoked = false;
  const broker = await createAiClientMqtt({ ca, cert: read('server'), key: read('server-key') }, async (identity) => {
    assert.deepEqual(identity, peer);
    if (revoked) throw new Error('revoked');
    return { peer, mqttClientId, routes: [route], expiresAt: new Date(Date.now() + 60000).toISOString() };
  }, 100);
  try {
    broker.server.listen(0, '127.0.0.1');
    await once(broker.server, 'listening');
    const address = broker.server.address();
    assert.ok(address && typeof address !== 'string');
    const connect = (clientId: string) => mqtt.connectAsync(`mqtts://127.0.0.1:${address.port}`, {
      clientId, protocolVersion: 4, reconnectPeriod: 0, servername: 'localhost', ca,
      cert: clientCert, key: read('client-key'), clean: true,
    });
    await assert.rejects(connect('wrong-client'), /Not authorized/i);
    const client = await connect(mqttClientId);
    try {
      await assert.rejects(connect(mqttClientId), /Not authorized/i);
      const other = aiClientDeliveryTopic({ ...route, scopeRef: 'other-camera' });
      const unauthorized = await client.subscribeAsync(other, { qos: 1 }).catch(() => []);
      assert.ok(unauthorized.every((subscription) => subscription.qos === 128));
      await client.subscribeAsync(topic, { qos: 1 });
      const received = once(client, 'message');
      const wake = { ...route, schemaVersion: 'veyviz.ai-client-wake.v1', noticeId: 'notice-a',
        createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 10000).toISOString() };
      assert.deepEqual(await broker.publish(wake), { accepted: true, noticeId: 'notice-a' });
      const [actualTopic, payload] = await received;
      assert.equal(actualTopic, topic);
      assert.equal(JSON.parse(payload.toString()).noticeId, 'notice-a');
      const deliveredAfterRevocation: string[] = [];
      client.on('message', (_topic, body) => deliveredAfterRevocation.push(JSON.parse(body.toString()).noticeId));
      const disconnected = new Promise<void>((resolve) => client.once('close', resolve));
      revoked = true;
      await broker.publish({ ...wake, noticeId: 'notice-b' });
      await disconnected;
      assert.deepEqual(deliveredAfterRevocation, []);
      await assert.rejects(connect(mqttClientId), /Not authorized/i);
    } finally {
      client.end(true);
    }
  } finally {
    await broker.close();
  }
});
