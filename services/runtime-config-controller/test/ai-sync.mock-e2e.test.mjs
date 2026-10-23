import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { AiWakeNoticeSchema, buildAiWakeTopic, validateAiWakeNotice } from '@veyviz/contracts';
import { RuntimeConfigController } from '../dist/index.js';
import { RuntimeConfigStreamPolicyPublisher } from '../dist/index.js';
import { TopologySyncService } from '../../topology/dist/services/topology-sync.service.js';

const mqttBridgeSource = readFileSync(
  new URL('../../mqtt-bridge/src/index.ts', import.meta.url),
  'utf8',
);
const aiNoticeRoute = mqttBridgeSource.match(
  /url\.pathname === '(\/bridge\/ai-notices)' && req\.method === 'POST'/,
)?.[1];
assert.equal(
  aiNoticeRoute,
  '/bridge/ai-notices',
  'publisher route must be registered by mqtt-bridge',
);

const association = {
  family: 'topology',
  tenantId: 'tenant-a',
  connectorDeviceId: 'connector-1',
  connectorAgentId: 'agent-1',
  serviceClientId: 'ai-worker-1',
  associationVersion: 4,
  enabled: true,
};

test('topology snapshot publication excludes job rows and uses only the topology epoch', async () => {
  const topology = { ...association, associationVersion: 17 };
  const { family: _family, ...jobs } = association;
  const published = [];
  const controller = new RuntimeConfigController({}, {}, {}, undefined, {
    publishSnapshot: async () => ({}),
    loadSnapshot: async () => ({ aiWakeAssociations: [jobs, topology] }),
  }, { publishAiSyncChanged: async (row) => { published.push(row); } });
  await controller.publishTopologySnapshot({ tenantId: 'tenant-a', version: 1, sourceEventId: 'event-1', snapshot: {} });
  assert.deepEqual(published, [topology]);
  const publisher = new RuntimeConfigStreamPolicyPublisher({}, {
    mqttBridgeBaseUrl: 'http://mqtt-bridge:4000', mqttBridgeToken: 'test-token',
    fetch: async () => { throw new Error('must not publish job epoch'); },
  });
  await assert.rejects(publisher.publishAiSyncChanged(jobs, 'event-1'), /family_mismatch/);
});

function createQuery(read, single = false) {
  let sort = {};
  let limit = Infinity;
  const query = {
    session() {
      return this;
    },
    sort(value) {
      sort = value;
      return this;
    },
    limit(value) {
      limit = value;
      return this;
    },
    lean() {
      return this;
    },
    async exec() {
      const rows = read();
      if (!Array.isArray(rows)) return rows;
      const [field, direction] = Object.entries(sort)[0] ?? [];
      const ordered = [...rows];
      if (field) ordered.sort((left, right) => (left[field] - right[field]) * direction);
      const selected = ordered.slice(0, limit);
      return single ? (selected[0] ?? null) : selected;
    },
  };
  return query;
}

function createOwnerModel(rows) {
  const matches = (row, filter) =>
    Object.entries(filter).every(([key, value]) => {
      if (key === 'seq' && value && typeof value === 'object' && '$gt' in value)
        return row.seq > value.$gt;
      if (value && typeof value === 'object' && '$exists' in value)
        return (row[key] !== undefined) === value.$exists;
      return row[key] === value;
    });
  return {
    find(filter = {}) {
      return createQuery(() => rows.filter((row) => matches(row, filter)));
    },
    findOne(filter = {}) {
      return createQuery(() => rows.filter((row) => matches(row, filter)), true);
    },
  };
}

function createTopologySyncOwner() {
  const topology = {
    events: [
      {
        tenantId: association.tenantId,
        seq: 90,
        eventId: 'topology-event-90',
        type: 'topology.site.upsert',
        entityType: 'site',
        entityId: 'site-a',
        occurredAt: new Date('2026-09-30T08:00:00.000Z'),
        schemaVersion: 1,
        payload: { id: 'site-a', name: 'Gated Community' },
      },
    ],
    criteria: [],
  };
  const eventModel = createOwnerModel(topology.events);
  eventModel.db = {
    startSession: async () => ({
      withTransaction: async (operation) => operation(),
      endSession: async () => {},
    }),
  };
  const owner = new TopologySyncService(
    createOwnerModel([]),
    createOwnerModel([]),
    createOwnerModel([
      {
        id: 'camera-1',
        tenantId: association.tenantId,
        cameraId: 'camera-1',
        agentId: 'agent-1',
        siteId: 'site-a',
        name: 'Main Gate',
        permitted: true,
        labels: [],
        enabledAiRuleIntents: ['queue_zone'],
      },
    ]),
    createOwnerModel([
      {
        id: 'calibration-2',
        tenantId: association.tenantId,
        registryId: 'camera-1',
        cameraId: 'camera-1',
        agentId: 'agent-1',
        siteId: 'site-a',
        status: 'published',
        calibrationVersion: 2,
        frame: { streamVariant: 'hd_ai', width: 1920, height: 1080 },
        createdAt: new Date('2026-09-30T07:00:00.000Z'),
        updatedAt: new Date('2026-09-30T07:00:00.000Z'),
      },
    ]),
    createOwnerModel([]),
    eventModel,
    createOwnerModel(topology.criteria),
  );
  return { owner, topology };
}

test('mock worker pulls Hub config after an acknowledged wake and recovers by snapshot after an expired cursor', async () => {
  const notices = [];
  const pullRequests = [];
  const current = { aiWakeAssociations: [association] };
  const { owner: topologySyncOwner, topology } = createTopologySyncOwner();
  let failNextPublish = true;
  const publisher = new RuntimeConfigStreamPolicyPublisher(
    {},
    {
      mqttBridgeBaseUrl: 'http://mqtt-bridge:4000',
      mqttBridgeToken: 'test-token',
      fetch: async (url, init) => {
        assert.equal(url, `http://mqtt-bridge:4000${aiNoticeRoute}`);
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

  // HTTP is mocked, but its snapshot/delta responses come from the real TopologySyncService owner.
  // The wake itself carries no configuration; the worker pulls the saved rule over HTTPS.
  const queueRule = {
    tenantId: association.tenantId,
    siteId: 'site-a',
    registryId: 'camera-1',
    cameraId: 'camera-1',
    calibrationVersion: 2,
    geometryId: 'queue-zone-1',
    ruleId: 'queue-rule-1',
    criteriaRevisionId: 'criteria-revision-1',
    criteriaHash: `sha256:${'a'.repeat(64)}`,
    active: true,
    enabled: true,
    criteria: {
      intent: 'queue_zone',
      ruleName: 'Main gate queue',
      alertTypeKey: 'queue_threshold',
      severity: 'medium',
      schedule: { mode: 'always_active', timezone: 'Asia/Kolkata' },
      contributesToOccupancy: false,
      contributesToAnalytics: true,
      queueDepthThreshold: 4,
    },
  };
  const includeMeasurementConfig = true;
  const snapshotUrl = `https://hub/api/topology/snapshot?includeMeasurementConfig=${includeMeasurementConfig}`;
  const hubFetch = async (url) => {
    pullRequests.push(url);
    const requestUrl = new URL(url);
    if (requestUrl.pathname === '/api/topology/snapshot') {
      const includeMeasurementConfig =
        requestUrl.searchParams.get('includeMeasurementConfig') === 'true';
      assert.equal(includeMeasurementConfig, true, 'every config snapshot requests measurement data');
      return new Response(
        JSON.stringify(
          await topologySyncOwner.getSnapshot(association.tenantId, includeMeasurementConfig),
        ),
        {
          status: 200,
        },
      );
    }
    if (requestUrl.pathname === '/api/topology/changes') {
      try {
        assert.equal(
          requestUrl.searchParams.get('includeMeasurementConfig'),
          'true',
          'every config delta requests measurement data',
        );
        const result = await topologySyncOwner.listChanges(
          association.tenantId,
          requestUrl.searchParams.get('after') ?? undefined,
          undefined,
          undefined,
          requestUrl.searchParams.get('includeMeasurementConfig') === 'true',
        );
        return new Response(JSON.stringify(result), { status: 200 });
      } catch (error) {
        const status = typeof error?.getStatus === 'function' ? error.getStatus() : 500;
        const body =
          typeof error?.getResponse === 'function' ? error.getResponse() : { error: 'owner_error' };
        return new Response(JSON.stringify(body), { status });
      }
    }
    throw new Error(`unexpected mocked Hub URL: ${url}`);
  };
  const pulledSnapshot = await (await hubFetch(snapshotUrl)).json();
  assert.equal(pulledSnapshot.data.cameras[0].id, 'camera-1');
  assert.deepEqual(pulledSnapshot.data.aiRuleCriteria, []);

  topology.criteria.push({
    ...queueRule,
    criteria: queueRule.criteria,
  });
  const ruleChange = {
    tenantId: association.tenantId,
    seq: 91,
    eventId: 'drawing-publication-event-91',
    correlationId: 'drawing-publication-1',
    type: 'topology.aiRuleCriteria.upsert',
    entityType: 'aiRuleCriteria',
    entityId: queueRule.ruleId,
    occurredAt: new Date('2026-09-30T08:01:00.000Z'),
    schemaVersion: 1,
    entityVersion: 1,
    payload: { ...queueRule.criteria, ruleId: queueRule.ruleId, alertTypeKey: 'queue_threshold' },
  };
  topology.events.push(ruleChange);
  const delta = await (
    await hubFetch(
      `https://hub/api/topology/changes?after=${pulledSnapshot.data.nextCursor}&includeMeasurementConfig=${includeMeasurementConfig}`,
    )
  ).json();
  assert.equal(delta.data.changes[0].entityId, 'queue-rule-1');
  assert.equal(delta.data.changes[0].publicationId, 'drawing-publication-1');
  assert.equal(delta.data.changes[0].payload.alertTypeKey, 'queue_threshold');
  assert.equal(delta.data.nextCursor, '91');

  topology.events.splice(0, topology.events.length, ruleChange);
  const expired = await hubFetch(
    `https://hub/api/topology/changes?after=1&includeMeasurementConfig=${includeMeasurementConfig}`,
  );
  assert.equal(expired.status, 410);
  const recovered = await (await hubFetch(snapshotUrl)).json();
  assert.equal(
    recovered.data.nextCursor,
    '91',
    'expired cursor recovery starts at a fresh snapshot',
  );
  assert.deepEqual(
    recovered.data.aiRuleCriteria.map(
      ({ ruleId, geometryId, calibrationVersion, alertTypeKey }) => ({
        ruleId,
        geometryId,
        calibrationVersion,
        alertTypeKey,
      }),
    ),
    [
      {
        ruleId: 'queue-rule-1',
        geometryId: 'queue-zone-1',
        calibrationVersion: 2,
        alertTypeKey: 'queue_threshold',
      },
    ],
    'fresh-snapshot recovery includes the saved Drawing rule and its Alert Type',
  );
  const noDuplicate = await (
    await hubFetch(
      `https://hub/api/topology/changes?after=${recovered.data.nextCursor}&includeMeasurementConfig=${includeMeasurementConfig}`,
    )
  ).json();
  assert.deepEqual(noDuplicate.data.changes, []);
  assert.equal(pullRequests.length, 5);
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

test('partial multi-worker wake publication retries the same notice IDs before acknowledging the snapshot', async () => {
  const secondAssociation = {
    ...association,
    connectorDeviceId: 'connector-2',
    connectorAgentId: 'agent-2',
    serviceClientId: 'ai-worker-2',
  };
  const attempts = [];
  let failSecondAssociation = true;
  const publisher = new RuntimeConfigStreamPolicyPublisher(
    {},
    {
      mqttBridgeBaseUrl: 'http://mqtt-bridge:4000',
      mqttBridgeToken: 'test-token',
      fetch: async (_url, init) => {
        const notice = JSON.parse(init.body).notice;
        attempts.push(notice);
        if (notice.serviceClientId === secondAssociation.serviceClientId && failSecondAssociation) {
          failSecondAssociation = false;
          return new Response(JSON.stringify({ error: 'broker unavailable' }), { status: 503 });
        }
        return new Response(JSON.stringify({ accepted: true, noticeId: notice.noticeId }), {
          status: 200,
        });
      },
    },
  );
  let snapshotWrites = 0;
  const controller = new RuntimeConfigController(
    {},
    {},
    {},
    undefined,
    {
      publishSnapshot: async () => {
        snapshotWrites++;
        return { tenantId: association.tenantId, idempotent: snapshotWrites > 1 };
      },
      loadSnapshot: async () => ({ aiWakeAssociations: [association, secondAssociation] }),
    },
    publisher,
  );
  const snapshot = {
    tenantId: association.tenantId,
    version: 13,
    sourceEventId: 'topology-event-multi-worker-1',
    snapshot: { aiWakeAssociations: [association, secondAssociation] },
  };

  await assert.rejects(controller.publishTopologySnapshot(snapshot), /rejected_503/);
  await controller.publishTopologySnapshot(snapshot);

  assert.equal(snapshotWrites, 2);
  assert.deepEqual(
    attempts.map((notice) => notice.serviceClientId),
    ['ai-worker-1', 'ai-worker-2', 'ai-worker-1', 'ai-worker-2'],
  );
  assert.equal(attempts[0].noticeId, attempts[2].noticeId);
  assert.equal(attempts[1].noticeId, attempts[3].noticeId);
});
