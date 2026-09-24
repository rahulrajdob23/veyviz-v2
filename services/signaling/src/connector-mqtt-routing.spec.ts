import assert from 'node:assert/strict';
import test from 'node:test';
import {
  connectorOfferTopic,
  parseConnectorTopic,
  connectorAnswerMatches,
  selectConnectorScope,
  subscribeCameraAnswers,
} from './connector-mqtt-routing.js';
const target = { resourceId: 'box-cam-05', agentId: 'box', cameraId: 'cam-05' };
const row = {
  id: target.resourceId,
  agentId: 'box',
  cameraId: 'cam-05',
  status: 'online',
  streamRuntime: {
    viewerPeer: { running: true, ready: true, reportedAt: 1000, signalingScope: 'camera' },
  },
};
test('fresh canonical camera readiness selects exact scoped topics; absence preserves legacy', () => {
  assert.equal(selectConnectorScope(row, target, 1500), 'camera');
  assert.equal(selectConnectorScope(row, target, 36000), 'camera');
  assert.equal(selectConnectorScope(row, target, 36001), null);
  assert.equal(
    connectorOfferTopic('test-an', { ...target, scope: 'camera' }),
    'tenants/test-an/agents/box/cameras/cam-05/webrtc/offer',
  );
  const legacy = structuredClone(row);
  delete (legacy.streamRuntime.viewerPeer as { signalingScope?: string }).signalingScope;
  assert.equal(selectConnectorScope(legacy, target, 1500), 'agent');
  assert.equal(
    connectorOfferTopic('test-an', { ...target, scope: 'agent' }),
    'tenants/test-an/agents/box/webrtc/offer',
  );
});
test('stale, future, missing, unready, duplicate binding and unknown scope cannot select a route', () => {
  for (const bad of [
    { ...row, id: 'other' },
    { ...row, agentId: 'other' },
    { ...row, cameraId: 'other' },
    { ...row, status: 'offline' },
    {},
  ])
    assert.equal(selectConnectorScope(bad, target, 1500), null);
  for (const peer of [
    { ...row.streamRuntime.viewerPeer, reportedAt: 1600 },
    { ...row.streamRuntime.viewerPeer, reportedAt: -40000 },
    { ...row.streamRuntime.viewerPeer, ready: false },
    { ...row.streamRuntime.viewerPeer, signalingScope: 'invented' },
  ])
    assert.equal(
      selectConnectorScope({ ...row, streamRuntime: { viewerPeer: peer } }, target, 1500),
      null,
    );
});
test('answer scope and every camera/agent binding must match the pending offer', () => {
  const expected = { ...target, scope: 'camera' as const };
  assert.equal(connectorAnswerMatches(expected, expected), true);
  for (const actual of [
    undefined,
    { ...expected, cameraId: 'cam-06' },
    { ...expected, agentId: 'other' },
    { ...expected, scope: 'agent' as const },
  ])
    assert.equal(connectorAnswerMatches(expected, actual), false);
  assert.deepEqual(parseConnectorTopic('tenants/test-an/agents/box/cameras/cam-05/webrtc/answer'), {
    tenantId: 'test-an',
    agentId: 'box',
    cameraId: 'cam-05',
    scope: 'camera',
    leaf: 'webrtc/answer',
  });
  assert.equal(parseConnectorTopic('tenants/test-an/agents/box/cameras/+/webrtc/answer'), null);
  assert.equal(
    parseConnectorTopic('tenants/test-an/agents/box/cameras/cam-05/webrtc/answer/extra'),
    null,
  );
});
test('denied camera subscription retries after ACL convergence without restarting MQTT', () => {
  const timers: Array<() => void> = [];
  const topics: string[] = [];
  let attempts = 0;
  const stop = subscribeCameraAnswers(
    {
      connected: true,
      subscribe(topic, callback) {
        topics.push(topic);
        callback(null, [{ qos: ++attempts === 1 ? 128 : 1 }]);
      },
    },
    (fn) => {
      timers.push(fn);
      return undefined as never;
    },
  );
  assert.equal(attempts, 1);
  assert.equal(timers.length, 1);
  timers.shift()!();
  assert.equal(attempts, 2);
  assert.equal(timers.length, 0);
  assert.deepEqual([...new Set(topics)], ['tenants/+/agents/+/cameras/+/webrtc/answer']);
  stop();
});
