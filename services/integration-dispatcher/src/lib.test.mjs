import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWebhookRequest,
  compareStreamIds,
  deliverWebhook,
  assertAllowedWebhookTarget,
  isRetryableStatus,
  nextRetryDelayMs,
  parseNumber,
  parseWatchlistChange,
  processSubscription,
  resolveSigningSecret,
  retryScheduleMs,
  signPayload,
  tenantWatchlistStream,
  toTopologyChange,
} from './lib.mjs';

const ORIGINAL_ENV = { ...process.env };

function restoreEnv() {
  process.env = { ...ORIGINAL_ENV };
}

function createFakeDb({ topologyEvents = [] } = {}) {
  const updates = [];
  return {
    updates,
    collection(name) {
      if (name === 'integration_subscriptions') {
        return {
          updateOne: async (filter, update) => {
            updates.push({ filter, update });
            return { matchedCount: 1, modifiedCount: 1 };
          },
        };
      }
      if (name === 'topology_sync_events') {
        return {
          find: (filter) => {
            const matches = topologyEvents
              .filter((event) => {
                const tenantMatches = event.tenantId === filter.tenantId;
                const cursorMatches = Number(event.seq) > Number(filter.seq?.$gt ?? 0);
                const typeMatches =
                  !filter.type?.$in?.length || filter.type.$in.includes(event.type);
                return tenantMatches && cursorMatches && typeMatches;
              })
              .sort((left, right) => Number(left.seq) - Number(right.seq));
            return {
              sort() {
                return this;
              },
              limit() {
                return this;
              },
              async next() {
                return matches[0] ?? null;
              },
            };
          },
        };
      }
      throw new Error(`unexpected collection ${name}`);
    },
  };
}

function createFakeRedis(streams = {}) {
  const reads = [];
  return {
    reads,
    async xrange(key, start, end, countKeyword, count) {
      reads.push({ key, start, end, countKeyword, count });
      return streams[key] ?? [];
    },
  };
}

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

test('toTopologyChange emits string cursors and schema defaults', () => {
  assert.deepEqual(
    toTopologyChange({
      seq: 1842,
      eventId: 'evt-topology-1',
      type: 'topology.camera.upsert',
      entityType: 'camera',
      entityId: 'camera-1',
      occurredAt: '2026-04-15T12:31:00.000Z',
      payload: {
        id: 'camera-1',
      },
    }),
    {
      cursor: '1842',
      eventId: 'evt-topology-1',
      type: 'topology.camera.upsert',
      entityType: 'camera',
      entityId: 'camera-1',
      occurredAt: '2026-04-15T12:31:00.000Z',
      schemaVersion: 1,
      entityVersion: undefined,
      payload: {
        id: 'camera-1',
      },
      tombstone: undefined,
    },
  );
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

test('processSubscription delivers the next tenant-scoped topology event and advances the cursor', async () => {
  restoreEnv();
  process.env.TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://kgfaiservices.veyviz.com';
  process.env.TOPOLOGY_SECRET = 'topology-shared-secret';

  const db = createFakeDb({
    topologyEvents: [
      {
        tenantId: 'pukalakkatt-builders',
        seq: 41,
        eventId: 'wrong-tenant-event',
        type: 'topology.camera.upsert',
        entityType: 'camera',
        entityId: 'cam-02',
        occurredAt: '2026-06-25T09:55:00.000Z',
        payload: { cameraId: 'cam-02' },
      },
      {
        tenantId: 'kgf-studio',
        seq: 39,
        eventId: 'old-event',
        type: 'topology.camera.upsert',
        entityType: 'camera',
        entityId: 'cam-old',
        occurredAt: '2026-06-25T09:56:00.000Z',
        payload: { cameraId: 'cam-old' },
      },
      {
        tenantId: 'kgf-studio',
        seq: 42,
        eventId: 'topology-event-42',
        type: 'topology.camera.upsert',
        entityType: 'camera',
        entityId: 'cam-01',
        occurredAt: '2026-06-25T10:00:00.000Z',
        payload: {
          cameraId: 'cam-01',
          agentId: 'full-screen-cinemas-ground',
        },
      },
    ],
  });
  const calls = [];
  const status = {};

  await processSubscription(
    db,
    createFakeRedis(),
    {
      _id: 'subscription-1',
      tenantId: 'kgf-studio',
      clientId: 'kgf-ai-service',
      domain: 'topology',
      webhookUrl: 'https://kgfaiservices.veyviz.com/veyviz/webhooks/topology',
      signingSecretRef: 'TOPOLOGY_SECRET',
      lastAckedCursor: '40',
      subscribedEvents: ['topology.camera.upsert'],
    },
    {
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        return { ok: true, status: 202 };
      },
      now: new Date('2026-06-25T10:01:00.000Z'),
      requestTimeoutMs: 500,
      status,
    },
  );

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://kgfaiservices.veyviz.com/veyviz/webhooks/topology');
  assert.equal(calls[0].init.headers['X-Veyviz-Domain'], 'topology');
  assert.equal(calls[0].init.headers['X-Veyviz-Cursor'], '42');
  assert.equal(calls[0].init.headers['X-Veyviz-Tenant-Id'], 'kgf-studio');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.tenantId, 'kgf-studio');
  assert.deepEqual(body.payload, {
    cameraId: 'cam-01',
    agentId: 'full-screen-cinemas-ground',
  });
  assert.deepEqual(db.updates[0].filter, {
    _id: 'subscription-1',
    tenantId: 'kgf-studio',
    clientId: 'kgf-ai-service',
    domain: 'topology',
  });
  assert.equal(db.updates[0].update.$set.lastAckedCursor, '42');
  assert.equal(status.lastDeliveredEvent, 'topology-event-42');
});

test('processSubscription delivers watchlist events from the tenant-specific Redis stream', async () => {
  restoreEnv();
  process.env.WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://kgfaiservices.veyviz.com';
  process.env.WATCHLIST_SECRET = 'watchlist-shared-secret';

  const streamKey = 'tenant:pukalakkatt-builders:watchlist:change:stream';
  const redis = createFakeRedis({
    [streamKey]: [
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
    ],
  });
  const db = createFakeDb();
  const calls = [];

  await processSubscription(
    db,
    redis,
    {
      _id: 'subscription-2',
      tenantId: 'pukalakkatt-builders',
      clientId: 'pukalakkatt-ai-service',
      domain: 'watchlist',
      webhookUrl: 'https://kgfaiservices.veyviz.com/veyviz/webhooks/watchlist',
      signingSecretRef: 'WATCHLIST_SECRET',
      lastAckedCursor: '',
      subscribedEvents: ['watchlist.person.upsert'],
    },
    {
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        return { ok: true, status: 202 };
      },
      now: new Date('2026-06-25T10:03:00.000Z'),
      requestTimeoutMs: 500,
    },
  );

  assert.equal(redis.reads[0].key, streamKey);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.headers['X-Veyviz-Domain'], 'watchlist');
  assert.equal(calls[0].init.headers['X-Veyviz-Cursor'], '1713000000000-0');
  assert.equal(calls[0].init.headers['X-Veyviz-Tenant-Id'], 'pukalakkatt-builders');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.tenantId, 'pukalakkatt-builders');
  assert.equal(body.person.id, 'person-1');
  assert.equal(body.person.name, 'Person One');
  assert.equal(db.updates[0].update.$set.lastAckedCursor, '1713000000000-0');
});

test('processSubscription dead-letters unsafe webhook destinations without calling the network', async () => {
  restoreEnv();
  process.env.TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://kgfaiservices.veyviz.com';
  process.env.TOPOLOGY_SECRET = 'topology-shared-secret';

  const db = createFakeDb({
    topologyEvents: [
      {
        tenantId: 'kgf-studio',
        seq: 50,
        eventId: 'topology-event-50',
        type: 'topology.camera.upsert',
        entityType: 'camera',
        entityId: 'cam-50',
        occurredAt: '2026-06-25T10:04:00.000Z',
        payload: { cameraId: 'cam-50' },
      },
    ],
  });
  let called = false;

  await processSubscription(
    db,
    createFakeRedis(),
    {
      _id: 'subscription-3',
      tenantId: 'kgf-studio',
      clientId: 'kgf-ai-service',
      domain: 'topology',
      webhookUrl: 'https://not-allowed.example.com/veyviz/webhooks/topology',
      signingSecretRef: 'TOPOLOGY_SECRET',
      lastAckedCursor: '49',
    },
    {
      fetchImpl: async () => {
        called = true;
        return { ok: true, status: 200 };
      },
      now: new Date('2026-06-25T10:05:00.000Z'),
      requestTimeoutMs: 500,
    },
  );

  assert.equal(called, false);
  assert.match(db.updates[0].update.$set.lastError, /not in the configured allowlist/i);
  assert.ok(db.updates[0].update.$set.deadLetteredAt instanceof Date);
  assert.deepEqual(db.updates[0].update.$unset, { nextRetryAt: '' });
});
