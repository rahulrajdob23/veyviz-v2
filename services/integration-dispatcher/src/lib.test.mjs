import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  assertSubscriptionConfigLoaded,
  buildWebhookRequest,
  compareStreamIds,
  deliverWebhook,
  assertAllowedWebhookTarget,
  isDeliveryPaused,
  isRetryableStatus,
  markFailure,
  nextRetryDelayMs,
  parseNumber,
  parseWatchlistChange,
  probeState,
  processSubscription,
  resolveAiServiceDeploymentMode,
  reportDeliveryState,
  resolveSigningSecret,
  retryScheduleMs,
  signPayload,
  tenantWatchlistStream,
} from './lib.mjs';

const ORIGINAL_ENV = { ...process.env };

function restoreEnv() {
  process.env = { ...ORIGINAL_ENV, AI_SERVICE_DEPLOYMENT_MODE: 'cloud' };
}

test('AI deployment mode defaults to on-premise and fails on invalid configuration', () => {
  for (const raw of [undefined, '', ' ', 'on_premise']) assert.equal(resolveAiServiceDeploymentMode(raw), 'on_premise');
  assert.equal(resolveAiServiceDeploymentMode('cloud'), 'cloud');
  for (const raw of ['onprem', 'CLOUD', 'false']) assert.throws(() => resolveAiServiceDeploymentMode(raw), /AI_SERVICE_DEPLOYMENT_MODE/);
});

test('on-premise configuration sync never reads full events or sends HTTP webhooks', async () => {
  for (const domain of ['watchlist', 'topology']) {
    const forbidden = () => { throw new Error('configuration transport must not be called'); };
    await processSubscription({ collection: forbidden }, { xrange: forbidden }, { domain }, {
      aiDeploymentMode: '', fetchImpl: forbidden, topologySyncChanges: forbidden,
    });
  }
});

function stateKey({ tenantId, clientId, domain }) {
  return `${tenantId}|${clientId}|${domain}`;
}

/**
 * The dispatcher owns exactly one collection now: its delivery state. Any other collection access
 * is a bug — the config authority is device-identity over RPC and topology owns its own outbox.
 */
function createFakeDb({ deliveryState = null } = {}) {
  const updates = [];
  const documents = new Map();
  if (deliveryState) {
    documents.set(stateKey(deliveryState), { ...deliveryState });
  }
  return {
    updates,
    documents,
    collection(name) {
      if (name !== 'integration_delivery_state') {
        throw new Error(`unexpected collection ${name}`);
      }
      return {
        async findOne(filter) {
          return documents.get(stateKey(filter)) ?? null;
        },
        async updateOne(filter, update, options) {
          updates.push({ filter, update, options });
          const key = stateKey(filter);
          const current = documents.get(key) ?? { ...filter };
          Object.assign(current, update.$set ?? {});
          for (const field of Object.keys(update.$unset ?? {})) {
            delete current[field];
          }
          documents.set(key, current);
          return { matchedCount: 1, modifiedCount: 1 };
        },
      };
    },
  };
}

function createFakeRedis(streams = {}) {
  const reads = [];
  return {
    reads,
    async xrange(key, start, end, countKeyword, count) {
      reads.push({ command: 'xrange', key, start, end, countKeyword, count });
      const entries = streams[key] ?? [];
      if (start === '-') {
        return entries.slice(0, Number(count) || entries.length);
      }
      const after = String(start).replace(/^\(/, '');
      return entries
        .filter(([cursor]) => compareStreamIds(cursor, after) > 0)
        .slice(0, Number(count) || entries.length);
    },
    async xrevrange(key, start, end, countKeyword, count) {
      reads.push({ command: 'xrevrange', key, start, end, countKeyword, count });
      return [...(streams[key] ?? [])].reverse().slice(0, Number(count) || 1);
    },
  };
}

function topologyPullStub(changes) {
  const calls = [];
  return {
    calls,
    pull: async (payload) => {
      calls.push(payload);
      const after = Number(payload.after || '0') || 0;
      return {
        data: {
          changes: changes
            .filter((change) => Number(change.cursor) > after)
            .slice(0, Number(payload.limit) || 50),
        },
      };
    },
  };
}

const TOPOLOGY_SUBSCRIPTION = {
  tenantId: 'kgf-studio',
  clientId: 'kgf-ai-service',
  domain: 'topology',
  enabled: true,
  webhookUrl: 'https://kgfaiservices.veyviz.com/veyviz/webhooks/topology',
  signingSecretRef: 'TOPOLOGY_SECRET',
  replayWindowSeconds: 300,
  updatedAt: '2026-06-20T00:00:00.000Z',
};

const WATCHLIST_SUBSCRIPTION = {
  tenantId: 'pukalakkatt-builders',
  clientId: 'pukalakkatt-ai-service',
  domain: 'watchlist',
  enabled: true,
  webhookUrl: 'https://kgfaiservices.veyviz.com/veyviz/webhooks/watchlist',
  signingSecretRef: 'WATCHLIST_SECRET',
  replayWindowSeconds: 300,
  updatedAt: '2026-06-20T00:00:00.000Z',
};

const TOPOLOGY_CHANGES = [
  {
    cursor: '41',
    eventId: 'topology-event-41',
    type: 'topology.zone.upsert',
    entityType: 'zone',
    entityId: 'zone-1',
    occurredAt: '2026-06-25T09:55:00.000Z',
    schemaVersion: 1,
    payload: { zoneId: 'zone-1' },
  },
  {
    cursor: '42',
    eventId: 'topology-event-42',
    type: 'topology.camera.upsert',
    entityType: 'camera',
    entityId: 'cam-01',
    occurredAt: '2026-06-25T10:00:00.000Z',
    schemaVersion: 1,
    payload: { cameraId: 'cam-01', agentId: 'full-screen-cinemas-ground' },
  },
];

const WATCHLIST_ENTRIES = [
  [
    '1713000000000-0',
    [
      'eventId',
      'watchlist-event-1',
      'schemaVersion',
      '1',
      'type',
      'watchlist.person.upsert',
      'personId',
      'person-1',
      'occurredAt',
      '2026-06-25T10:02:00.000Z',
      'person',
      JSON.stringify({ name: 'Person One' }),
    ],
  ],
  [
    '1713000001000-0',
    [
      'eventId',
      'watchlist-event-2',
      'type',
      'watchlist.person.upsert',
      'personId',
      'person-2',
      'occurredAt',
      '2026-06-25T10:03:00.000Z',
      'person',
      JSON.stringify({ name: 'Person Two' }),
    ],
  ],
];

const WATCHLIST_STREAM_KEY = 'tenant:pukalakkatt-builders:watchlist:change:stream';

test('parseNumber keeps positive numbers and falls back for invalid values', () => {
  assert.equal(parseNumber('2500', 1000), 2500);
  assert.equal(parseNumber('0', 1000), 1000);
  assert.equal(parseNumber('not-a-number', 1000), 1000);
});

test('tenantWatchlistStream scopes streams per tenant', () => {
  assert.equal(
    tenantWatchlistStream('tenant-a', 'watchlist:change:stream'),
    'tenant:tenant-a:watchlist:change:stream',
  );
});

test('compareStreamIds orders redis stream cursors', () => {
  assert.ok(compareStreamIds('1713000000000-0', '1712999999000-5') > 0);
  assert.ok(compareStreamIds('1713000000000-0', '1713000000000-1') < 0);
  assert.equal(compareStreamIds('bad-cursor', '1713000000000-1'), 0);
});

test('parseWatchlistChange normalizes upserts and tombstones', () => {
  const upsert = parseWatchlistChange('1713000000000-0', [
    'eventId',
    'evt-1',
    'schemaVersion',
    '1',
    'type',
    'watchlist.person.upsert',
    'personId',
    'person-1',
    'occurredAt',
    '2026-04-15T12:30:00.000Z',
    'person',
    JSON.stringify({ name: 'Ada' }),
  ]);
  const deletion = parseWatchlistChange('1713000001000-0', [
    'type',
    'watchlist.person.delete',
    'personId',
    'person-2',
    'tombstone',
    JSON.stringify({ personId: 'person-2' }),
  ]);

  assert.deepEqual(upsert, {
    cursor: '1713000000000-0',
    eventId: 'evt-1',
    type: 'watchlist.person.upsert',
    personId: 'person-1',
    occurredAt: '2026-04-15T12:30:00.000Z',
    schemaVersion: 1,
    person: {
      id: 'person-1',
      name: 'Ada',
    },
    tombstone: undefined,
  });
  assert.deepEqual(deletion, {
    cursor: '1713000001000-0',
    eventId: '1713000001000-0',
    type: 'watchlist.person.delete',
    personId: 'person-2',
    occurredAt: '1970-01-01T00:00:00.000Z',
    schemaVersion: 1,
    person: undefined,
    tombstone: {
      personId: 'person-2',
    },
  });
});

test('resolveSigningSecret reads secret references from environment variables', () => {
  process.env.DISPATCHER_SIGNING_SECRET = 'shared-secret';

  assert.equal(resolveSigningSecret('env:DISPATCHER_SIGNING_SECRET'), 'shared-secret');
  assert.equal(resolveSigningSecret('DISPATCHER_SIGNING_SECRET'), 'shared-secret');
  assert.equal(resolveSigningSecret('env:MISSING_SECRET'), null);
});

test('assertAllowedWebhookTarget fails closed without an allowlist', () => {
  const original = process.env.INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS;
  delete process.env.INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS;

  assert.throws(
    () => assertAllowedWebhookTarget('https://receiver.example.test/hooks/watchlist', 'watchlist'),
    /allowlist is not configured/i,
  );

  if (original === undefined) {
    delete process.env.INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS;
  } else {
    process.env.INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS = original;
  }
});

test('assertAllowedWebhookTarget allows only HTTPS URLs under configured bases', () => {
  const originalIntegration = process.env.INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS;
  const originalWatchlist = process.env.WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS;
  process.env.INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://shared.example.test/base';
  process.env.WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://watchlist.example.test';

  assert.doesNotThrow(() =>
    assertAllowedWebhookTarget('https://watchlist.example.test/hooks/one', 'watchlist'),
  );
  assert.doesNotThrow(() =>
    assertAllowedWebhookTarget('https://shared.example.test/base/topology', 'topology'),
  );
  assert.throws(
    () => assertAllowedWebhookTarget('http://watchlist.example.test/hooks/one', 'watchlist'),
    /must use HTTPS/i,
  );
  assert.throws(
    () => assertAllowedWebhookTarget('https://evil.example.test/hooks/one', 'watchlist'),
    /not in the configured allowlist/i,
  );

  if (originalIntegration === undefined) {
    delete process.env.INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS;
  } else {
    process.env.INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS = originalIntegration;
  }
  if (originalWatchlist === undefined) {
    delete process.env.WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS;
  } else {
    process.env.WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS = originalWatchlist;
  }
});

test('signPayload is deterministic for the same input', () => {
  const signature = signPayload(
    'shared-secret',
    'evt-1',
    '2026-04-15T12:30:00.000Z',
    '{"cursor":"1"}',
  );

  assert.equal(
    signature,
    'sha256=2a25797deced74632e8199653412bb2b56b6bdd0e306a7d39587f14e3a2d5f1e',
  );
});

test('retry helpers classify retryable responses and cap the schedule', () => {
  assert.equal(isRetryableStatus(408), true);
  assert.equal(isRetryableStatus(429), true);
  assert.equal(isRetryableStatus(500), true);
  assert.equal(isRetryableStatus(400), false);
  assert.equal(nextRetryDelayMs(0), retryScheduleMs[0]);
  assert.equal(nextRetryDelayMs(3), retryScheduleMs[3]);
  assert.equal(nextRetryDelayMs(99), retryScheduleMs.at(-1));
});

test('buildWebhookRequest creates the signed delivery request used by the dispatcher', () => {
  restoreEnv();
  process.env.INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://kgfaiservices.veyviz.com';
  process.env.VENDOR_SIGNING_SECRET = 'vendor-shared-secret';

  const request = buildWebhookRequest(
    {
      domain: 'topology',
      tenantId: 'kgf-studio',
      webhookUrl: 'https://kgfaiservices.veyviz.com/veyviz/webhooks/topology',
      signingSecretRef: 'env:VENDOR_SIGNING_SECRET',
      replayWindowSeconds: 600,
    },
    {
      cursor: '42',
      eventId: 'topology-event-1',
      type: 'topology.camera.upsert',
      body: { cursor: '42', eventId: 'topology-event-1', type: 'topology.camera.upsert' },
    },
    { now: new Date('2026-06-25T10:00:00.000Z') },
  );

  assert.equal(request.ok, true);
  assert.equal(request.url, 'https://kgfaiservices.veyviz.com/veyviz/webhooks/topology');
  assert.equal(request.init.method, 'POST');
  assert.equal(request.init.redirect, 'error');
  assert.equal(request.init.headers['Content-Type'], 'application/json');
  assert.equal(request.init.headers['X-Veyviz-Event-Id'], 'topology-event-1');
  assert.equal(request.init.headers['X-Veyviz-Event-Type'], 'topology.camera.upsert');
  assert.equal(request.init.headers['X-Veyviz-Timestamp'], '2026-06-25T10:00:00.000Z');
  assert.equal(request.init.headers['X-Veyviz-Replay-Window-Seconds'], '600');
  assert.equal(request.init.headers['X-Veyviz-Domain'], 'topology');
  assert.equal(request.init.headers['X-Veyviz-Cursor'], '42');
  assert.match(request.init.headers['X-Veyviz-Signature'], /^sha256=[a-f0-9]{64}$/);
  assert.equal(
    request.init.body,
    '{"cursor":"42","eventId":"topology-event-1","type":"topology.camera.upsert"}',
  );
});

test('buildWebhookRequest fails closed when tenant context is missing', () => {
  restoreEnv();
  process.env.INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://kgfaiservices.veyviz.com';
  process.env.VENDOR_SIGNING_SECRET = 'vendor-shared-secret';

  const request = buildWebhookRequest(
    {
      domain: 'topology',
      webhookUrl: 'https://kgfaiservices.veyviz.com/veyviz/webhooks/topology',
      signingSecretRef: 'env:VENDOR_SIGNING_SECRET',
    },
    {
      cursor: '42',
      eventId: 'topology-event-1',
      type: 'topology.camera.upsert',
      body: { cursor: '42', eventId: 'topology-event-1', type: 'topology.camera.upsert' },
    },
    { now: new Date('2026-06-25T10:00:00.000Z') },
  );

  assert.equal(request.ok, false);
  assert.equal(request.retryable, false);
  assert.match(request.reason, /tenant context is required/i);
});

test('deliverWebhook posts signed watchlist changes through the injected fetch implementation', async () => {
  restoreEnv();
  process.env.WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://kgfaiservices.veyviz.com';
  process.env.WATCHLIST_SECRET = 'watchlist-shared-secret';
  const calls = [];
  const delivery = await deliverWebhook(
    {
      domain: 'watchlist',
      tenantId: 'kgf-studio',
      webhookUrl: 'https://kgfaiservices.veyviz.com/veyviz/webhooks/watchlist',
      signingSecretRef: 'WATCHLIST_SECRET',
      replayWindowSeconds: 300,
    },
    {
      cursor: '1713000000000-0',
      eventId: 'watchlist-event-1',
      type: 'watchlist.person.upsert',
      body: { cursor: '1713000000000-0', eventId: 'watchlist-event-1' },
    },
    {
      now: new Date('2026-06-25T10:05:00.000Z'),
      requestTimeoutMs: 500,
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        return { ok: true, status: 204 };
      },
    },
  );

  assert.deepEqual(delivery, { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://kgfaiservices.veyviz.com/veyviz/webhooks/watchlist');
  assert.equal(calls[0].init.headers['X-Veyviz-Domain'], 'watchlist');
  assert.equal(calls[0].init.headers['X-Veyviz-Event-Type'], 'watchlist.person.upsert');
  assert.equal(calls[0].init.headers['X-Veyviz-Cursor'], '1713000000000-0');
  assert.equal(typeof calls[0].init.signal?.aborted, 'boolean');
});

test('deliverWebhook classifies vendor responses for retry and dead-letter behavior', async () => {
  restoreEnv();
  process.env.INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://kgfaiservices.veyviz.com';
  process.env.VENDOR_SIGNING_SECRET = 'vendor-shared-secret';
  const subscription = {
    domain: 'topology',
    tenantId: 'kgf-studio',
    webhookUrl: 'https://kgfaiservices.veyviz.com/veyviz/webhooks/topology',
    signingSecretRef: 'env:VENDOR_SIGNING_SECRET',
  };
  const event = {
    cursor: '7',
    eventId: 'topology-event-7',
    type: 'topology.zone.upsert',
    body: { cursor: '7' },
  };

  assert.deepEqual(
    await deliverWebhook(subscription, event, {
      fetchImpl: async () => ({ ok: false, status: 400 }),
    }),
    {
      ok: false,
      retryable: false,
      reason: 'webhook returned 400',
      statusCode: 400,
    },
  );
  assert.deepEqual(
    await deliverWebhook(subscription, event, {
      fetchImpl: async () => ({ ok: false, status: 503 }),
    }),
    {
      ok: false,
      retryable: true,
      reason: 'webhook returned 503',
      statusCode: 503,
    },
  );
});

test('deliverWebhook fails closed before network access when destination or secret is unsafe', async () => {
  restoreEnv();
  process.env.WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://kgfaiservices.veyviz.com';
  let called = false;

  const wrongHost = await deliverWebhook(
    {
      domain: 'watchlist',
      webhookUrl: 'https://evil.example.com/hook',
      signingSecretRef: 'MISSING_SECRET',
    },
    {
      cursor: '1',
      eventId: 'evt-1',
      type: 'watchlist.person.upsert',
      body: {},
    },
    {
      fetchImpl: async () => {
        called = true;
        return { ok: true, status: 200 };
      },
    },
  );
  assert.equal(called, false);
  assert.equal(wrongHost.ok, false);
  assert.equal(wrongHost.retryable, false);
  assert.match(wrongHost.reason, /not in the configured allowlist/i);

  const missingSecret = await deliverWebhook(
    {
      domain: 'watchlist',
      webhookUrl: 'https://kgfaiservices.veyviz.com/veyviz/webhooks/watchlist',
      signingSecretRef: 'MISSING_SECRET',
    },
    {
      cursor: '2',
      eventId: 'evt-2',
      type: 'watchlist.person.upsert',
      body: {},
    },
    {
      fetchImpl: async () => {
        called = true;
        return { ok: true, status: 200 };
      },
    },
  );
  assert.equal(called, false);
  assert.equal(missingSecret.ok, false);
  assert.equal(missingSecret.retryable, false);
  assert.match(missingSecret.reason, /could not be resolved/i);
});

test('deliverWebhook reports timeout-style failures as retryable', async () => {
  restoreEnv();
  process.env.INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://kgfaiservices.veyviz.com';
  process.env.VENDOR_SIGNING_SECRET = 'vendor-shared-secret';

  const delivery = await deliverWebhook(
    {
      domain: 'topology',
      tenantId: 'kgf-studio',
      webhookUrl: 'https://kgfaiservices.veyviz.com/veyviz/webhooks/topology',
      signingSecretRef: 'env:VENDOR_SIGNING_SECRET',
    },
    {
      cursor: '9',
      eventId: 'topology-event-9',
      type: 'topology.camera.upsert',
      body: {},
    },
    {
      requestTimeoutMs: 1,
      fetchImpl: (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    },
  );

  assert.equal(delivery.ok, false);
  assert.equal(delivery.retryable, true);
  assert.equal(delivery.reason, 'webhook request timed out');
});

test('processSubscription pulls topology changes over rpc, delivers, and advances its own cursor', async () => {
  restoreEnv();
  process.env.TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://kgfaiservices.veyviz.com';
  process.env.TOPOLOGY_SECRET = 'topology-shared-secret';

  const db = createFakeDb({
    deliveryState: {
      tenantId: 'kgf-studio',
      clientId: 'kgf-ai-service',
      domain: 'topology',
      lastAckedCursor: '41',
    },
  });
  const topology = topologyPullStub(TOPOLOGY_CHANGES);
  const reports = [];
  const calls = [];
  const status = {};

  await processSubscription(db, createFakeRedis(), TOPOLOGY_SUBSCRIPTION, {
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 202 };
    },
    now: new Date('2026-06-25T10:01:00.000Z'),
    requestTimeoutMs: 500,
    status,
    topologySyncChanges: topology.pull,
    reportDeliveryState: (subscription, state) => reports.push({ subscription, state }),
  });

  assert.deepEqual(topology.calls, [{ tenantId: 'kgf-studio', after: '41', limit: 50 }]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://kgfaiservices.veyviz.com/veyviz/webhooks/topology');
  assert.equal(calls[0].init.headers['X-Veyviz-Domain'], 'topology');
  assert.equal(calls[0].init.headers['X-Veyviz-Cursor'], '42');
  assert.equal(calls[0].init.headers['X-Veyviz-Tenant-Id'], 'kgf-studio');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.tenantId, 'kgf-studio');
  assert.deepEqual(body.payload, { cameraId: 'cam-01', agentId: 'full-screen-cinemas-ground' });

  const write = db.updates.find((entry) => entry.update.$set?.lastAckedCursor);
  assert.deepEqual(write.filter, {
    tenantId: 'kgf-studio',
    clientId: 'kgf-ai-service',
    domain: 'topology',
  });
  assert.equal(write.options.upsert, true);
  assert.equal(write.update.$set.lastAckedCursor, '42');
  assert.equal(status.lastDeliveredEvent, 'topology-event-42');
  assert.equal(reports.length, 1);
  assert.equal(reports[0].state.lastAckedCursor, '42');
  assert.equal(reports[0].state.consecutiveFailures, 0);
  assert.equal(reports[0].state.deadLetteredAt, null);
});

test('cached topology webhook is suppressed when the current owner transport no longer authorizes it', async () => {
  restoreEnv();
  const db = createFakeDb({ deliveryState: { tenantId: 'kgf-studio', clientId: 'kgf-ai-service',
    domain: 'topology', lastAckedCursor: '41' } });
  let reads = 0;
  await processSubscription(db, createFakeRedis(), TOPOLOGY_SUBSCRIPTION, {
    topologySyncChanges: topologyPullStub(TOPOLOGY_CHANGES).pull,
    acquireTopologyWebhookDelivery: async () => { reads++; return null; },
    fetchImpl: async () => { throw new Error('inactive transport must not deliver'); },
  });
  assert.equal(reads, 1);
  assert.equal(db.updates.some((entry) => entry.update.$set?.lastAckedCursor), false);
});

test('acknowledged topology delivery commits its cursor even when releasing the transport lease fails', async () => {
  restoreEnv();
  process.env.TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://kgfaiservices.veyviz.com';
  process.env.TOPOLOGY_SECRET = 'topology-shared-secret';
  const db = createFakeDb({ deliveryState: { tenantId: 'kgf-studio', clientId: 'kgf-ai-service', domain: 'topology', lastAckedCursor: '41' } });
  const status = {};
  await processSubscription(db, createFakeRedis(), TOPOLOGY_SUBSCRIPTION, {
    topologySyncChanges: topologyPullStub(TOPOLOGY_CHANGES).pull,
    acquireTopologyWebhookDelivery: async () => ({ expiresAt: new Date(Date.now() + 120000).toISOString(),
      release: async () => { throw new Error('release RPC unavailable'); } }),
    fetchImpl: async () => ({ ok: true, status: 202 }),
    status,
  });
  assert.ok(db.updates.some((entry) => entry.update.$set?.lastAckedCursor === '42'));
  assert.equal(status.topologyLeaseReleaseFailed, true);
});

test('processSubscription delivers watchlist changes from the tenant stream and advances its own cursor', async () => {
  restoreEnv();
  process.env.WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://kgfaiservices.veyviz.com';
  process.env.WATCHLIST_SECRET = 'watchlist-shared-secret';

  const redis = createFakeRedis({ [WATCHLIST_STREAM_KEY]: WATCHLIST_ENTRIES });
  const db = createFakeDb({
    deliveryState: {
      tenantId: 'pukalakkatt-builders',
      clientId: 'pukalakkatt-ai-service',
      domain: 'watchlist',
      lastAckedCursor: '1713000000000-0',
    },
  });
  const reports = [];
  const calls = [];

  await processSubscription(db, redis, WATCHLIST_SUBSCRIPTION, {
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 202 };
    },
    now: new Date('2026-06-25T10:04:00.000Z'),
    requestTimeoutMs: 500,
    reportDeliveryState: (subscription, state) => reports.push({ subscription, state }),
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.headers['X-Veyviz-Domain'], 'watchlist');
  assert.equal(calls[0].init.headers['X-Veyviz-Cursor'], '1713000001000-0');
  assert.equal(calls[0].init.headers['X-Veyviz-Tenant-Id'], 'pukalakkatt-builders');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.person.id, 'person-2');
  assert.equal(
    db.updates.find((entry) => entry.update.$set?.lastAckedCursor).update.$set.lastAckedCursor,
    '1713000001000-0',
  );
  assert.equal(reports.at(-1).state.lastAckedCursor, '1713000001000-0');
});

test('processSubscription dead-letters topology on a persistent 500 and then stops calling out', async () => {
  restoreEnv();
  process.env.TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://kgfaiservices.veyviz.com';
  process.env.TOPOLOGY_SECRET = 'topology-shared-secret';

  const db = createFakeDb({
    deliveryState: {
      tenantId: 'kgf-studio',
      clientId: 'kgf-ai-service',
      domain: 'topology',
      lastAckedCursor: '41',
    },
  });
  const topology = topologyPullStub(TOPOLOGY_CHANGES);
  const reports = [];
  let attempts = 0;
  const options = {
    fetchImpl: async () => {
      attempts += 1;
      return { ok: false, status: 500 };
    },
    requestTimeoutMs: 500,
    maxAttempts: 1,
    topologySyncChanges: topology.pull,
    reportDeliveryState: (subscription, state) => reports.push(state),
  };

  await processSubscription(db, createFakeRedis(), TOPOLOGY_SUBSCRIPTION, options);
  assert.equal(attempts, 1);
  const failed = db.documents.get('kgf-studio|kgf-ai-service|topology');
  assert.ok(failed.deadLetteredAt instanceof Date);
  assert.equal(failed.consecutiveFailures, 1);
  assert.match(failed.lastError, /webhook returned 500/);
  assert.equal(failed.lastAckedCursor, '41', 'a failed delivery must not advance the cursor');
  assert.equal(reports.length, 1);
  assert.equal(reports[0].consecutiveFailures, 1);
  assert.ok(reports[0].deadLetteredAt);

  await processSubscription(db, createFakeRedis(), TOPOLOGY_SUBSCRIPTION, options);
  assert.equal(attempts, 1, 'a dead-lettered subscription must not keep calling the customer');
  assert.equal(topology.calls.length, 1, 'a dead-lettered subscription must not keep pulling');
});

test('processSubscription dead-letters watchlist on a persistent 500', async () => {
  restoreEnv();
  process.env.WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://kgfaiservices.veyviz.com';
  process.env.WATCHLIST_SECRET = 'watchlist-shared-secret';

  const redis = createFakeRedis({ [WATCHLIST_STREAM_KEY]: WATCHLIST_ENTRIES });
  const db = createFakeDb({
    deliveryState: {
      tenantId: 'pukalakkatt-builders',
      clientId: 'pukalakkatt-ai-service',
      domain: 'watchlist',
      lastAckedCursor: '1713000000000-0',
    },
  });
  const reports = [];
  let attempts = 0;

  await processSubscription(db, redis, WATCHLIST_SUBSCRIPTION, {
    fetchImpl: async () => {
      attempts += 1;
      return { ok: false, status: 500 };
    },
    requestTimeoutMs: 500,
    maxAttempts: 1,
    reportDeliveryState: (subscription, state) => reports.push(state),
  });

  assert.equal(attempts, 1);
  const failed = db.documents.get('pukalakkatt-builders|pukalakkatt-ai-service|watchlist');
  assert.ok(failed.deadLetteredAt instanceof Date);
  assert.equal(failed.lastAckedCursor, '1713000000000-0');
  assert.ok(reports.at(-1).deadLetteredAt);
});

test('processSubscription clears dead-letter state when the subscription config is newer', async () => {
  restoreEnv();
  process.env.TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://kgfaiservices.veyviz.com';
  process.env.TOPOLOGY_SECRET = 'topology-shared-secret';

  const db = createFakeDb({
    deliveryState: {
      tenantId: 'kgf-studio',
      clientId: 'kgf-ai-service',
      domain: 'topology',
      lastAckedCursor: '41',
      consecutiveFailures: 7,
      lastError: 'webhook returned 500',
      firstFailureAt: new Date('2026-06-24T00:00:00.000Z'),
      deadLetteredAt: new Date('2026-06-24T01:00:00.000Z'),
    },
  });
  const topology = topologyPullStub(TOPOLOGY_CHANGES);
  const calls = [];
  const reports = [];

  await processSubscription(
    db,
    createFakeRedis(),
    { ...TOPOLOGY_SUBSCRIPTION, updatedAt: '2026-06-25T09:00:00.000Z' },
    {
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        return { ok: true, status: 202 };
      },
      now: new Date('2026-06-25T10:01:00.000Z'),
      requestTimeoutMs: 500,
      topologySyncChanges: topology.pull,
      reportDeliveryState: (subscription, reported) => reports.push(reported),
    },
  );

  assert.equal(calls.length, 1, 'a reconfigured subscription must resume delivering');
  assert.equal(reports[0].deadLetteredAt, null, 'the recovery must be reported immediately');
  assert.equal(reports[0].consecutiveFailures, 0);
  const state = db.documents.get('kgf-studio|kgf-ai-service|topology');
  assert.equal(state.deadLetteredAt, undefined);
  assert.equal(state.firstFailureAt, undefined);
  assert.equal(state.consecutiveFailures, 0);
  assert.equal(state.lastAckedCursor, '42');
});

test('processSubscription starts a first-enable watchlist subscription at the tail', async () => {
  restoreEnv();
  process.env.WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://kgfaiservices.veyviz.com';
  process.env.WATCHLIST_SECRET = 'watchlist-shared-secret';

  const redis = createFakeRedis({ [WATCHLIST_STREAM_KEY]: WATCHLIST_ENTRIES });
  const db = createFakeDb();
  let called = false;

  await processSubscription(db, redis, WATCHLIST_SUBSCRIPTION, {
    fetchImpl: async () => {
      called = true;
      return { ok: true, status: 202 };
    },
    now: new Date('2026-06-25T10:04:00.000Z'),
  });

  assert.equal(called, false, 'first enable must not replay the retained stream at the customer');
  assert.equal(
    redis.reads.filter((read) => read.command === 'xrange' && read.start === '-').length,
    0,
    'first enable must not read the stream from the beginning',
  );
  assert.equal(redis.reads[0].command, 'xrevrange');
  assert.equal(
    db.documents.get('pukalakkatt-builders|pukalakkatt-ai-service|watchlist').lastAckedCursor,
    '1713000001000-0',
  );
});

test('processSubscription replays a first-enable topology subscription from the start of the outbox', async () => {
  restoreEnv();
  process.env.TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://kgfaiservices.veyviz.com';
  process.env.TOPOLOGY_SECRET = 'topology-shared-secret';

  const db = createFakeDb();
  const topology = topologyPullStub(TOPOLOGY_CHANGES);
  const calls = [];

  await processSubscription(db, createFakeRedis(), TOPOLOGY_SUBSCRIPTION, {
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 202 };
    },
    now: new Date('2026-06-25T10:01:00.000Z'),
    topologySyncChanges: topology.pull,
  });

  assert.deepEqual(topology.calls, [{ tenantId: 'kgf-studio', after: '0', limit: 50 }]);
  assert.equal(calls[0].init.headers['X-Veyviz-Cursor'], '41');
});

test('processSubscription skips past topology events the subscription did not subscribe to', async () => {
  restoreEnv();
  process.env.TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://kgfaiservices.veyviz.com';
  process.env.TOPOLOGY_SECRET = 'topology-shared-secret';

  const db = createFakeDb();
  const topology = topologyPullStub([TOPOLOGY_CHANGES[0]]);
  let called = false;

  await processSubscription(
    db,
    createFakeRedis(),
    { ...TOPOLOGY_SUBSCRIPTION, subscribedEvents: ['topology.camera.upsert'] },
    {
      fetchImpl: async () => {
        called = true;
        return { ok: true, status: 202 };
      },
      now: new Date('2026-06-25T10:01:00.000Z'),
      topologySyncChanges: topology.pull,
    },
  );

  assert.equal(called, false);
  assert.equal(
    db.documents.get('kgf-studio|kgf-ai-service|topology').lastAckedCursor,
    '41',
    'an unsubscribed event must advance the cursor or push stalls forever',
  );
});

test('processSubscription never dispatches a domain the dispatcher cannot deliver', async () => {
  restoreEnv();
  const db = createFakeDb();
  const status = {};
  let called = false;

  await processSubscription(
    db,
    createFakeRedis({ 'tenant:kgf-studio:watchlist:change:stream': WATCHLIST_ENTRIES }),
    { ...TOPOLOGY_SUBSCRIPTION, domain: 'forensics' },
    {
      fetchImpl: async () => {
        called = true;
        return { ok: true, status: 202 };
      },
      status,
      topologySyncChanges: async () => {
        throw new Error('forensics must not pull topology');
      },
    },
  );

  assert.equal(called, false);
  assert.equal(db.updates.length, 0);
  assert.equal(status.lastSkippedDomain, 'forensics');
  assert.equal(status.skippedDomainCount, 1);
});

test('processSubscription dead-letters unsafe webhook destinations without calling the network', async () => {
  restoreEnv();
  process.env.TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://kgfaiservices.veyviz.com';
  process.env.TOPOLOGY_SECRET = 'topology-shared-secret';

  const db = createFakeDb({
    deliveryState: {
      tenantId: 'kgf-studio',
      clientId: 'kgf-ai-service',
      domain: 'topology',
      lastAckedCursor: '41',
    },
  });
  const topology = topologyPullStub(TOPOLOGY_CHANGES);
  let called = false;

  await processSubscription(
    db,
    createFakeRedis(),
    {
      ...TOPOLOGY_SUBSCRIPTION,
      webhookUrl: 'https://not-allowed.example.com/veyviz/webhooks/topology',
    },
    {
      fetchImpl: async () => {
        called = true;
        return { ok: true, status: 200 };
      },
      now: new Date('2026-06-25T10:05:00.000Z'),
      requestTimeoutMs: 500,
      topologySyncChanges: topology.pull,
    },
  );

  assert.equal(called, false);
  const write = db.updates.at(-1);
  assert.match(write.update.$set.lastError, /not in the configured allowlist/i);
  assert.ok(write.update.$set.deadLetteredAt instanceof Date);
  assert.deepEqual(write.update.$unset, { nextRetryAt: '' });
});

test('a failed delivery-state write-back is logged and never blocks the delivery', async () => {
  restoreEnv();
  process.env.TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://kgfaiservices.veyviz.com';
  process.env.TOPOLOGY_SECRET = 'topology-shared-secret';

  const db = createFakeDb({
    deliveryState: {
      tenantId: 'kgf-studio',
      clientId: 'kgf-ai-service',
      domain: 'topology',
      lastAckedCursor: '41',
    },
  });
  const topology = topologyPullStub(TOPOLOGY_CHANGES);
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (message) => warnings.push(message);

  try {
    await processSubscription(db, createFakeRedis(), TOPOLOGY_SUBSCRIPTION, {
      fetchImpl: async () => ({ ok: true, status: 202 }),
      now: new Date('2026-06-25T10:01:00.000Z'),
      topologySyncChanges: topology.pull,
      reportDeliveryState: async () => {
        throw new Error('device identity is unavailable');
      },
    });
  } finally {
    console.warn = originalWarn;
  }

  assert.equal(db.documents.get('kgf-studio|kgf-ai-service|topology').lastAckedCursor, '42');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /delivery state write-back failed/);
});

test('write-back is immediate on a state change and throttled for cursor-only progress', async () => {
  const db = createFakeDb();
  const states = db.collection('integration_delivery_state');
  const reports = [];
  const options = {
    reportDeliveryState: (_subscription, state) => reports.push(state),
    now: new Date('2026-06-25T10:00:00.000Z'),
  };
  const previous = {
    tenantId: 'kgf-studio',
    clientId: 'kgf-ai-service',
    domain: 'topology',
    lastAckedCursor: '41',
    consecutiveFailures: 0,
    lastReportAt: new Date('2026-06-25T09:59:30.000Z'),
  };

  assert.equal(
    await reportDeliveryState(
      states,
      TOPOLOGY_SUBSCRIPTION,
      previous,
      { ...previous, lastAckedCursor: '42' },
      options,
    ),
    false,
    'cursor-only progress inside the throttle window must not be reported',
  );
  assert.equal(reports.length, 0);

  assert.equal(
    await reportDeliveryState(
      states,
      TOPOLOGY_SUBSCRIPTION,
      previous,
      {
        ...previous,
        lastAckedCursor: '42',
        consecutiveFailures: 1,
        lastError: 'webhook returned 500',
      },
      options,
    ),
    true,
    'a failure-state change must be reported immediately',
  );
  assert.equal(reports.length, 1);

  assert.equal(
    await reportDeliveryState(
      states,
      TOPOLOGY_SUBSCRIPTION,
      { ...previous, lastReportAt: new Date('2026-06-25T09:58:00.000Z') },
      { ...previous, lastAckedCursor: '42' },
      options,
    ),
    true,
    'cursor-only progress must be reported once the throttle window has passed',
  );
  assert.equal(reports.length, 2);
  assert.equal(reports[1].lastAckedCursor, '42');
});

test('a dispatcher that has never loaded its subscriptions is not healthy', () => {
  // Cold start, config RPC failed: cachedSubscriptions is empty because nothing was ever
  // read, not because the owner said "no subscriptions". Left unmarked, runOnce delivered
  // nothing and /health answered 200 ok:true.
  assert.throws(
    () => assertSubscriptionConfigLoaded({ configLoadedAt: null, configStaleReason: 'ECONNRESET' }),
    /never loaded: ECONNRESET/,
  );
  // Cold start where the very first refresh has not even been attempted yet.
  assert.throws(
    () => assertSubscriptionConfigLoaded({ configLoadedAt: null, configStaleReason: null }),
    /never loaded: no config refresh has been attempted yet/,
  );
  // One good load is enough: staleness after that is deliberately tolerated so a
  // device-identity blip does not stop delivering.
  assert.doesNotThrow(() =>
    assertSubscriptionConfigLoaded({
      configLoadedAt: '2026-06-25T10:00:00.000Z',
      configStaleReason: 'ECONNRESET',
    }),
  );
  // An owner that really did answer "no subscriptions" stays healthy.
  assert.doesNotThrow(() =>
    assertSubscriptionConfigLoaded({
      configLoadedAt: '2026-06-25T10:00:00.000Z',
      configStaleReason: null,
    }),
  );
});

test('runOnce applies the never-loaded guard before reporting itself healthy', () => {
  // main.mjs runs its poll loop on import, so it cannot be imported here. The guard being
  // wired into runOnce is the half of the fix that unit-testing the helper cannot cover.
  const source = readFileSync(new URL('./main.mjs', import.meta.url), 'utf8');
  const runOnce = source.slice(
    source.indexOf('async function runOnce'),
    source.indexOf('async function main'),
  );
  assert.ok(runOnce.length > 0, 'runOnce must still exist in main.mjs');
  assert.match(runOnce, /assertSubscriptionConfigLoaded\(status\)/);
});

test('the poll loop can recover its health after a failure', () => {
  // The never-loaded guard above made a cold-start config failure throw. Recovering from that
  // throw was gated on `!status.lastFailureReason`, a field nothing ever clears - so the first
  // blip pinned /health at 503 forever. That is not merely a stale status page: '/' is BOTH the
  // liveness and the readiness probe for this deployment, so a permanent 503 makes Kubernetes
  // restart the pod on a loop. The loop must therefore ask "did anything fail during THIS poll",
  // which is what the monotonic counter answers and a never-cleared string cannot.
  const source = readFileSync(new URL('./main.mjs', import.meta.url), 'utf8');
  const loop = source.slice(source.indexOf('async function main'));
  assert.ok(loop.length > 0, 'main must still exist in main.mjs');
  assert.doesNotMatch(
    loop,
    /if \(!status\.lastFailureReason\)/,
    'health recovery must not be gated on a field that is never cleared',
  );
  assert.match(loop, /const failuresBeforePoll = Number\(status\.failureSeq \|\| 0\)/);
  assert.match(loop, /Number\(status\.failureSeq \|\| 0\) === failuresBeforePoll/);
});

test('markFailure counts each failure so a later clean poll can restore health', async () => {
  const states = { updateOne: async () => ({ acknowledged: true }) };
  const status = { failureSeq: 0, healthy: true };
  const subscription = { tenantId: 't1', clientId: 'c1', domain: 'watchlist' };

  await markFailure(states, subscription, null, 'first outage', true, 502, { status });
  assert.equal(status.failureSeq, 1);
  assert.equal(status.healthy, false);

  // Identical reason twice: a string comparison could not tell these apart, which is why the
  // counter exists rather than a before/after diff of lastFailureReason.
  await markFailure(states, subscription, null, 'first outage', true, 502, { status });
  assert.equal(status.failureSeq, 2);
});

test('isDeliveryPaused holds a subscription until its retry falls due and once dead-lettered', () => {
  const now = new Date('2026-06-25T10:00:00.000Z');
  assert.equal(isDeliveryPaused({}, now), false);
  assert.equal(isDeliveryPaused({ nextRetryAt: new Date('2026-06-25T10:00:30.000Z') }, now), true);
  assert.equal(isDeliveryPaused({ nextRetryAt: new Date('2026-06-25T09:59:30.000Z') }, now), false);
  assert.equal(
    isDeliveryPaused({ deadLetteredAt: new Date('2026-06-24T00:00:00.000Z') }, now),
    true,
  );
});

test('a failed delivery to a customer webhook does not make this process unhealthy to Kubernetes', async () => {
  const states = { updateOne: async () => ({ acknowledged: true }) };
  const now = new Date('2026-06-25T10:00:00.000Z');
  const status = {
    startedAt: now.toISOString(),
    lastPollAt: now.toISOString(),
    configLoadedAt: now.toISOString(),
    firstPollCompletedAt: now.toISOString(),
    failureSeq: 0,
    healthy: true,
  };

  await markFailure(
    states,
    { tenantId: 't1', clientId: 'c1', domain: 'watchlist' },
    null,
    "customer's webhook answered 500",
    true,
    500,
    { status },
  );

  // The delivery signal still records it...
  assert.equal(status.healthy, false);
  // ...but liveness and readiness are about THIS process, so neither moves. If this flips,
  // one customer's broken endpoint restarts the pod and stops deliveries for every other
  // customer, which restarting cannot fix.
  const probe = probeState(status, { nowMs: now.getTime() });
  assert.deepEqual(
    { live: probe.live, ready: probe.ready },
    { live: true, ready: true },
    'a customer endpoint failure must not fail our liveness or readiness probe',
  );
});

test('probeState is not ready until the first poll has loaded a config and completed', () => {
  const startedAt = new Date('2026-06-25T10:00:00.000Z');
  const nowMs = startedAt.getTime() + 2000;
  const booting = probeState(
    { startedAt: startedAt.toISOString(), lastPollAt: startedAt.toISOString(), healthy: true },
    { nowMs },
  );
  assert.equal(booting.live, true, 'a booting process is alive, so liveness must not kill it');
  assert.equal(booting.ready, false, 'it has delivered nothing yet, so it is not ready');
  assert.match(booting.reason, /first poll has not completed/);

  const configLoadedButPollUnfinished = probeState(
    {
      startedAt: startedAt.toISOString(),
      lastPollAt: startedAt.toISOString(),
      configLoadedAt: startedAt.toISOString(),
    },
    { nowMs },
  );
  assert.equal(configLoadedButPollUnfinished.ready, false);
});

test('probeState fails liveness only when the poll loop itself has stopped turning', () => {
  const lastPollAt = new Date('2026-06-25T10:00:00.000Z');
  const ready = {
    startedAt: lastPollAt.toISOString(),
    lastPollAt: lastPollAt.toISOString(),
    configLoadedAt: lastPollAt.toISOString(),
    firstPollCompletedAt: lastPollAt.toISOString(),
  };
  const stillTurning = probeState(ready, {
    nowMs: lastPollAt.getTime() + 299000,
    livenessStallMs: 300000,
  });
  assert.deepEqual(
    { live: stillTurning.live, ready: stillTurning.ready },
    {
      live: true,
      ready: true,
    },
  );

  const wedged = probeState(ready, {
    nowMs: lastPollAt.getTime() + 300000,
    livenessStallMs: 300000,
  });
  assert.equal(wedged.live, false, 'a wedged poll loop is the one thing a restart can fix');
  assert.equal(wedged.ready, false);
  assert.match(wedged.reason, /has not started an iteration/);
});
