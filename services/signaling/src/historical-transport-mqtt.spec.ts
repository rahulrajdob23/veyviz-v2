import assert from 'node:assert/strict';
import test from 'node:test';
import { HistoricalMqttTransport } from './historical-transport-mqtt.js';
import { HistoricalTransportError, type HistoricalTransportRequest } from './historical-transport.js';

function harness() {
  const now = Math.floor(Date.now() / 1000) * 1000, id = '11111111-1111-4111-8111-111111111111';
  const request: HistoricalTransportRequest = {
    command: { protocol: 'recording-historical-v1', ticketKind: 'recording_historical', principalType: 'user', subject: 'reader', binding: { tenantId: 'tenant-a', connectorId: 'connector-a', agentId: 'agent-a', connectorBootId: id, cameraResourceId: 'canonical-camera', cameraId: 'camera-a', sourceId: 'source-a', sourceVersion: 'v1', recorderId: 'recorder', channelId: '101' }, sessionId: id, commandId: id, revision: 1, action: 'open', issuedAt: now, expiresAt: now + 30000, leaseExpiresAt: now + 30000, transportPolicy: 'direct_then_turn' },
    access: { ticket: 'verified-rs256-ticket', expiresAt: now + 30000 }, route: 'direct', sdp: 'v=0\r\n',
  };
  const published: Array<{ topic: string; body: unknown; options: unknown }> = [];
  const mqtt = { connected: true, publish: (topic: string, payload: string, options: unknown, done: (error?: Error) => void) => {
    published.push({ topic, body: JSON.parse(payload), options }); done();
  } };
  const transport = new HistoricalMqttTransport(() => mqtt);
  const topic = 'tenants/tenant-a/agents/agent-a/cameras/camera-a/webrtc/answer';
  const answer = { ...request.command, sessionId: request.command.sessionId, commandId: request.command.commandId, revision: 1, binding: request.command.binding, state: 'opened', readerClosed: false, reason: 'none', route: 'direct', tenantId: 'tenant-a', agentId: 'agent-a', cameraId: 'camera-a', sdp: 'v=0\r\n' };
  return { request, published, mqtt, transport, topic, answer, receive: (body: unknown, path = topic) => transport.onAnswer(path, Buffer.from(JSON.stringify(body))) };
}
const errorStatus = (status: number) => (error: unknown) => error instanceof HistoricalTransportError && error.status === status;

test('historical MQTT dispatch uses only the enrolled camera topic and exact bounded command/access/route/SDP', async () => {
  const h = harness();
  const pending = h.transport.dispatch('offer', h.request);
  assert.deepEqual(h.published[0].body, h.request);
  assert.equal(h.published[0].topic, 'tenants/tenant-a/agents/agent-a/cameras/camera-a/webrtc/offer');
  const options = h.published[0].options as { qos: number; retain: boolean; properties: { messageExpiryInterval: number } };
  assert.equal(options.qos, 1);
  assert.equal(options.retain, false);
  assert.ok(options.properties.messageExpiryInterval > 0 && options.properties.messageExpiryInterval <= 30);
  h.receive(h.answer);
  assert.deepEqual(await pending, { answer: { type: 'answer', sdp: 'v=0\r\n' }, route: 'direct' });
});

test('historical answer correlation rejects wrong topic, route, command, revision and source binding', async () => {
  const h = harness();
  let settled = false;
  const pending = h.transport.dispatch('offer', h.request).then(value => { settled = true; return value; });
  for (const answer of [
    { ...h.answer, route: 'turn' }, { ...h.answer, commandId: 'different' }, { ...h.answer, revision: 2 },
    { ...h.answer, binding: { ...h.answer.binding, connectorId: 'different' } },
    { ...h.answer, binding: { ...h.answer.binding, sourceVersion: 'v2' } },
  ]) assert.equal(h.receive(answer), true);
  assert.equal(h.receive(h.answer, 'tenants/other/agents/agent-a/cameras/camera-a/webrtc/answer'), true);
  await Promise.resolve();
  assert.equal(settled, false);
  h.receive(h.answer);
  await pending;
});

test('ordinary Live answers pass through while unmatched historical answers cannot settle Live', () => {
  const h = harness();
  assert.equal(h.receive({ tenantId: 'tenant-a', cameraId: 'camera-a', sessionId: 'live', sdp: 'v=0' }), false);
  assert.equal(h.receive(h.answer), true);
});

test('session control waits for a matching real source acknowledgement rather than MQTT publish acceptance', async () => {
  const h = harness();
  h.request.command.action = 'pause';
  delete h.request.sdp;
  let settled = false;
  const pending = h.transport.dispatch('session', h.request).then(value => { settled = true; return value; });
  await Promise.resolve();
  assert.equal(settled, false);
  assert.deepEqual(h.published[0].body, h.request);
  h.receive({ ...h.answer, state: 'paused' });
  assert.deepEqual(await pending, { accepted: true, sessionId: h.request.command.sessionId, commandId: h.request.command.commandId, revision: 1, route: 'direct' });
});

test('cancelled historical offers release their waiter so a later bound attempt can proceed', async () => {
  const h = harness(), controller = new AbortController();
  const pending = h.transport.dispatch('offer', h.request, controller.signal);
  controller.abort();
  await assert.rejects(pending, errorStatus(499));
  const retry = h.transport.dispatch('offer', h.request);
  h.receive(h.answer);
  await retry;
});

test('unavailable source, rejected acknowledgement and invalid SDP never become fabricated success', async () => {
  const h = harness();
  h.mqtt.connected = false;
  await assert.rejects(h.transport.dispatch('offer', h.request), errorStatus(503));
  assert.equal(h.published.length, 0);
  h.mqtt.connected = true;
  const rejected = h.transport.dispatch('offer', h.request);
  h.receive({ ...h.answer, error: 'private provider details', state: 'rejected' });
  await assert.rejects(rejected, error => error instanceof HistoricalTransportError && error.code === 'historical_source_refused' && !error.message.includes('private'));
  const noSdp = h.transport.dispatch('offer', h.request);
  h.receive({ ...h.answer, sdp: undefined });
  await assert.rejects(noSdp, errorStatus(503));
});

test('expired grants and runtime shutdown cannot leave an active historical waiter', async () => {
  const h = harness();
  const stale = { ...h.request, command: { ...h.request.command, expiresAt: Date.now() - 1 } };
  await assert.rejects(h.transport.dispatch('offer', stale), errorStatus(403));
  const pending = h.transport.dispatch('offer', h.request);
  h.transport.close();
  await assert.rejects(pending, errorStatus(503));
});

test('a missing source answer times out and releases the correlation entry', async () => {
  const h = harness(), transport = new HistoricalMqttTransport(() => h.mqtt, 1);
  await assert.rejects(transport.dispatch('offer', h.request), errorStatus(504));
  const retry = transport.dispatch('offer', h.request);
  transport.onAnswer(h.topic, Buffer.from(JSON.stringify(h.answer)));
  await retry;
});

test('renew reoffers keep the same source session and cannot consume the preceding open answer', async () => {
  const h = harness();
  h.request.command = { ...h.request.command, action: 'renew', commandId: '22222222-2222-4222-8222-222222222222', revision: 2 };
  let settled = false;
  const pending = h.transport.dispatch('offer', h.request).then(value => { settled = true; return value; });
  h.receive(h.answer);
  await Promise.resolve();
  assert.equal(settled, false);
  h.receive({ ...h.answer, commandId: h.request.command.commandId, revision: 2 });
  await pending;
  assert.deepEqual((h.published[0].body as HistoricalTransportRequest).command.binding, h.answer.binding);
});

test('rate control accepts the actual positioned acknowledgement from the historical reader', async () => {
  const h = harness();
  h.request.command = { ...h.request.command, action: 'rate', rate: 2 };
  delete h.request.sdp;
  const pending = h.transport.dispatch('session', h.request);
  h.receive({ ...h.answer, state: 'positioned' });
  assert.equal((await pending).accepted, true);
});
