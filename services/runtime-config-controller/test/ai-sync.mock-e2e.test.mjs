import assert from 'node:assert/strict';
import test from 'node:test';
import { AiWakeNoticeSchema, buildAiWakeTopic, validateAiWakeNotice } from '@veyviz/contracts';
import { RuntimeConfigController } from '../dist/index.js';
import { RuntimeConfigStreamPolicyPublisher } from '../dist/index.js';

const association = {
  tenantId: 'tenant-a',
  connectorDeviceId: 'connector-1',
  connectorAgentId: 'agent-1',
  serviceClientId: 'ai-worker-1',
  associationVersion: 4,
  enabled: true,
};

test('mock worker pulls Hub config after an acknowledged wake and recovers by snapshot after an expired cursor', async () => {
  const current = { aiWakeAssociations: [association] };
  const notices = [];
  const pullRequests = [];
  let failNextPublish = true;
  const publisher = new RuntimeConfigStreamPolicyPublisher(
    {},
    {
      mqttBridgeBaseUrl: 'http://mqtt-bridge:4000',
      mqttBridgeToken: 'test-token',
      fetch: async (url, init) => {
        assert.equal(url, 'http://mqtt-bridge:4000/bridge/ai-wake');
        assert.equal(init.headers['x-internal-token'], 'test-token');
        const envelope = JSON.parse(init.body);
        notices.push(envelope.notice);
        if (failNextPublish) {
          failNextPublish = false;
          return new Response(JSON.stringify({ error: 'broker unavailable' }), { status: 503 });
        }
        return new Response(
          JSON.stringify({ accepted: true, noticeId: envelope.notice.noticeId }),
          { status: 200 },
        );
      },
    },
  );
  const authority = {
    publishSnapshot: async () => ({ tenantId: association.tenantId, idempotent: true }),
    loadSnapshot: async () => current,
  };
  const controller = new RuntimeConfigController({}, {}, {}, undefined, authority, publisher);
  const sourceEventId = 'topology-event-77';
  const snapshot = {
    tenantId: association.tenantId,
    version: 12,
    sourceEventId,
    snapshot: { aiWakeAssociations: [association] },
  };

  // A missing broker ACK leaves the upstream snapshot projection unacknowledged.
  await assert.rejects(controller.publishTopologySnapshot(snapshot), /rejected_503/);
  await controller.publishTopologySnapshot(snapshot);
  assert.equal(notices.length, 2);
  assert.equal(notices[0].noticeId, notices[1].noticeId, 'replay has a stable dedupe ID');

  const wake = AiWakeNoticeSchema.parse(notices[1]);
  const route = {
    tenantId: association.tenantId,
    connectorAgentId: association.connectorAgentId,
    serviceClientId: association.serviceClientId,
  };
  validateAiWakeNotice({
    topic: buildAiWakeTopic(route),
    payload: JSON.stringify(wake),
    currentAssociation: {
      ...route,
      associationVersion: association.associationVersion,
      enabled: true,
    },
    nowMs: Date.now(),
  });

  // Mocked HTTPS Hub responses model the worker pull contract. The wake itself carries no
  // configuration; the worker always pulls the authoritative snapshot/delta over HTTPS.
  let cursor = 'snapshot-91';
  const hubFetch = async (url) => {
    pullRequests.push(url);
    if (url.endsWith('/api/topology/snapshot'))
      return new Response(JSON.stringify({ data: { cameras: ['camera-1'], nextCursor: cursor } }), {
        status: 200,
      });
    if (url.endsWith(`/api/topology/changes?after=${cursor}`))
      return new Response(JSON.stringify({ data: { changes: [], nextCursor: cursor } }), {
        status: 200,
      });
    if (url.endsWith('/api/watchlist/changes?after=expired-cursor'))
      return new Response(JSON.stringify({ error: 'cursor-expired' }), { status: 410 });
    if (url.endsWith('/api/watchlist/snapshot'))
      return new Response(
        JSON.stringify({ data: { people: ['person-1'], nextCursor: 'watchlist-203' } }),
        { status: 200 },
      );
    throw new Error(`unexpected mocked Hub URL: ${url}`);
  };
  const pulledSnapshot = await (await hubFetch('https://hub/api/topology/snapshot')).json();
  cursor = pulledSnapshot.data.nextCursor;
  const delta = await (await hubFetch(`https://hub/api/topology/changes?after=${cursor}`)).json();
  assert.equal(pulledSnapshot.data.cameras[0], 'camera-1');
  assert.deepEqual(delta.data.changes, []);

  const expired = await hubFetch('https://hub/api/watchlist/changes?after=expired-cursor');
  assert.equal(expired.status, 410);
  const recovered = await (await hubFetch('https://hub/api/watchlist/snapshot')).json();
  assert.equal(
    recovered.data.nextCursor,
    'watchlist-203',
    'expired watchlist cursor recovery starts at a fresh snapshot',
  );
  assert.equal(pullRequests.length, 4);
});

test('AI sync publication refuses an HTTP success without the matching bridge acknowledgement', async () => {
  const publisher = new RuntimeConfigStreamPolicyPublisher(
    {},
    {
      mqttBridgeBaseUrl: 'http://mqtt-bridge:4000',
      mqttBridgeToken: 'test-token',
      fetch: async () =>
        new Response(JSON.stringify({ accepted: true, noticeId: 'wrong-id' }), {
          status: 200,
        }),
    },
  );
  await assert.rejects(
    publisher.publishAiSyncChanged(association, 'topology-event-78'),
    /acknowledgement_invalid/,
  );
});
