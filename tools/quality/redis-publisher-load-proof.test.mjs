import assert from 'node:assert/strict';
import { test } from 'node:test';

import { runRedisPublisherLoadProof } from './redis-publisher-load-proof.mjs';

function fieldArrayToMap(fields) {
  const map = {};
  for (let index = 0; index < fields.length; index += 2) {
    map[String(fields[index])] = String(fields[index + 1] ?? '');
  }
  return map;
}

class FakeInternalRedis {
  constructor() {
    this.streams = new Map();
    this.sameMillisecond = false;
    this.counter = 0;
  }

  addEntry(stream, fields) {
    const entries = this.streams.get(stream) || [];
    const ordinal = this.counter++;
    entries.push([this.sameMillisecond ? `1710000000000-${ordinal}` : `${1710000000000 + ordinal}-0`, fields]);
    this.streams.set(stream, entries);
  }

  async xrevrange(stream, _max, _min, _count, count) {
    return [...(this.streams.get(stream) || [])].reverse().slice(0, count);
  }

  async xrange(stream, min, _max, _count, count) {
    const [cursorMs, cursorSeq] = min.slice(1).split('-').map(BigInt);
    return (this.streams.get(stream) || []).filter(([id]) => {
      const [ms, seq] = id.split('-').map(BigInt);
      return ms > cursorMs || (ms === cursorMs && seq > cursorSeq);
    }).slice(0, count);
  }

  async quit() {
    return 'OK';
  }
}

class FakeGatewayRedis {
  constructor({ internalRedis, forward = true }) {
    this.internalRedis = internalRedis;
    this.forward = forward;
    this.counter = 0;
    this.streamsWritten = new Set();
  }

  async xadd(stream, ...args) {
    this.streamsWritten.add(stream);
    this.counter += 1;
    const messageId = `${1710000000000 + this.counter}-0`;
    const starIndex = args.findIndex((arg) => arg === '*');
    const fields = args.slice(starIndex + 1).map(String);
    const fieldMap = fieldArrayToMap(fields);
    assert.equal(fieldMap.publisher_username, 'redis_load_writer');
    if (this.forward) {
      this.internalRedis.addEntry('img:stream', [
        'source_stream',
        stream,
        'source_message_id',
        messageId,
        ...fields,
      ]);
    }
    return messageId;
  }

  async quit() {
    return 'OK';
  }
}

const env = {
  VEYVIZ_REDIS_PUBLISHER_LOAD_REDIS_URL:
    'rediss://redis_load_writer:super-secret-password@example.test:6379/0',
};

function createClients(options = {}) {
  const internalRedis = new FakeInternalRedis();
  return {
    internalRedis,
    gatewayRedis: new FakeGatewayRedis({
      internalRedis,
      forward: options.forward !== false,
    }),
  };
}

test('Redis publisher load proof records safe evidence when visibility meets targets', async () => {
  const result = await runRedisPublisherLoadProof({
    clients: createClients(),
    env,
    runId: 'load-proof-test',
    eventCount: 12,
    batchSize: 4,
    cameraCount: 3,
    targetRatePerSecond: 1000,
    pollTimeoutMs: 10,
    pollIntervalMs: 1,
    maxP95VisibilityMs: 1000,
    maxErrorRate: 0,
  });

  assert.equal(result.ok, true);
  assert.equal(result.summary.eventCount, 12);
  assert.equal(result.summary.observedVisible, 12);
  assert.equal(result.summary.errorRate, 0);
  assert.equal(result.evidenceRef, 'evidence://ops/redis/load-proof-test/external-load-proof');
  assert.equal(
    result.evidenceFilePatch.externalLoadProof.evidenceRef,
    'evidence://ops/redis/load-proof-test/external-load-proof',
  );
  const serialized = JSON.stringify(result);
  assert.doesNotMatch(serialized, /super-secret-password/u);
  assert.doesNotMatch(serialized, /rediss:\/\//u);
  assert.doesNotMatch(serialized, /example\.test/u);
});

test('Redis publisher load proof fails when events are not visible internally', async () => {
  const result = await runRedisPublisherLoadProof({
    clients: createClients({ forward: false }),
    env,
    runId: 'load-proof-fail',
    eventCount: 5,
    batchSize: 5,
    cameraCount: 2,
    targetRatePerSecond: 1000,
    pollTimeoutMs: 2,
    pollIntervalMs: 1,
    maxP95VisibilityMs: 1000,
    maxErrorRate: 0,
  });

  assert.equal(result.ok, false);
  assert.equal(result.summary.observedVisible, 0);
  assert.equal(result.summary.errorCount, 5);
  assert.equal(result.evidenceRef, null);
  assert.match(
    result.failed.map((check) => check.name).join('\n'),
    /publish-to-visibility p95 within target|external publisher load proof error rate/u,
  );
});

test('Redis publisher load proof rejects a colliding ID from a different publisher stream', async () => {
  const clients = createClients({ forward: false });
  const originalAdd = clients.gatewayRedis.xadd.bind(clients.gatewayRedis);
  clients.gatewayRedis.xadd = async (stream, ...args) => {
    const id = await originalAdd(stream, ...args);
    const fields = fieldArrayToMap(args.slice(args.indexOf('*') + 1));
    clients.internalRedis.addEntry('img:stream', [
      'source_stream', 'tenant:tenant-one:publisher:other_writer:img:stream',
      'source_message_id', id, 'meta', fields.meta,
    ]);
    return id;
  };
  const result = await runRedisPublisherLoadProof({
    clients, env, runId: 'load-proof-foreign-source', tenantId: 'tenant-one', keySchema: 'v2',
    eventCount: 1, batchSize: 1, cameraCount: 1, pollTimeoutMs: 2, pollIntervalMs: 1,
    maxErrorRate: 0,
  });

  assert.equal(result.ok, false);
  assert.equal(result.summary.observedVisible, 0);
  assert.equal(result.summary.errorCount, 1);
  assert.equal(result.evidenceRef, null);
});

test('incrementally observes more than 200 messages among other publishers while the run continues', async () => {
  const clients = createClients();
  clients.internalRedis.sameMillisecond = true;
  const originalAdd = clients.gatewayRedis.xadd.bind(clients.gatewayRedis);
  clients.gatewayRedis.xadd = async (stream, ...args) => {
    clients.internalRedis.addEntry('img:stream', [
      'source_stream', 'foreign-stream', 'source_message_id', '1710000000001-0',
    ]);
    return originalAdd(stream, ...args);
  };
  const result = await runRedisPublisherLoadProof({
    clients, env, runId: 'incremental', eventCount: 250, batchSize: 50, cameraCount: 2,
    targetRatePerSecond: 1000, pollTimeoutMs: 100, pollIntervalMs: 1,
    maxP95VisibilityMs: 1000, maxErrorRate: 0,
  });
  assert.equal(result.ok, true);
  assert.equal(result.summary.observedVisible, 250);
  assert.ok(result.summary.observedDuringPublish > 0);
  assert.match(result.summary.visibilityLatencyMeaning, /upper bound/);
});

test('matches a bridged message seen before its source acknowledgement arrives', async () => {
  const clients = createClients();
  let observed;
  const observedByCollector = new Promise(resolve => { observed = resolve; });
  const originalRange = clients.internalRedis.xrange.bind(clients.internalRedis);
  clients.internalRedis.xrange = async (...args) => {
    const entries = await originalRange(...args);
    if (entries.length) observed();
    return entries;
  };
  const originalAdd = clients.gatewayRedis.xadd.bind(clients.gatewayRedis);
  clients.gatewayRedis.xadd = async (stream, ...args) => {
    const id = await originalAdd(stream, ...args);
    await observedByCollector;
    await new Promise(resolve => setImmediate(resolve));
    return id;
  };
  const result = await runRedisPublisherLoadProof({
    clients, env, runId: 'delayed-ack', eventCount: 1, batchSize: 1, cameraCount: 1,
    pollTimeoutMs: 100, pollIntervalMs: 1, maxP95VisibilityMs: 1000, maxErrorRate: 0,
  });
  assert.equal(result.ok, true);
  assert.equal(result.summary.observedVisible, 1);
  assert.equal(result.summary.observedDuringPublish, 1);
});

test('missing or trimmed evidence cannot pass even with a permissive error threshold', async () => {
  const clients = createClients();
  clients.internalRedis.xrange = async () => [];
  const result = await runRedisPublisherLoadProof({
    clients, env, runId: 'trimmed', eventCount: 2, batchSize: 2, cameraCount: 1,
    pollTimeoutMs: 2, pollIntervalMs: 1, maxErrorRate: 0.99,
  });
  assert.equal(result.ok, false);
  assert.equal(result.evidenceRef, null);
  assert.match(result.failed.map(check => check.name).join('\n'), /all submitted IDs/);
});

test('visibility read errors stop the run without producing proof', async () => {
  const clients = createClients();
  clients.internalRedis.xrange = async () => { throw new Error('internal read unavailable'); };
  await assert.rejects(() => runRedisPublisherLoadProof({
    clients, env, runId: 'read-error', eventCount: 2, batchSize: 1, cameraCount: 1,
    targetRatePerSecond: 1000, pollTimeoutMs: 5, pollIntervalMs: 1,
  }), /internal read unavailable/);
});

test('publisher failure wakes a stalled collector without hanging', async () => {
  const clients = createClients();
  clients.internalRedis.xrange = () => new Promise(() => {});
  clients.gatewayRedis.xadd = async () => { throw new Error('publisher unavailable'); };
  await assert.rejects(() => runRedisPublisherLoadProof({
    clients, env, runId: 'publisher-error', eventCount: 1, batchSize: 1, cameraCount: 1,
    pollTimeoutMs: 5, pollIntervalMs: 1,
  }), /publisher unavailable/);
});

test('collector failure wakes a stalled publisher without hanging', async () => {
  const clients = createClients();
  clients.internalRedis.xrange = async () => { throw new Error('collector unavailable'); };
  clients.gatewayRedis.xadd = () => new Promise(() => {});
  await assert.rejects(() => runRedisPublisherLoadProof({
    clients, env, runId: 'collector-error', eventCount: 1, batchSize: 1, cameraCount: 1,
    pollTimeoutMs: 5, pollIntervalMs: 1,
  }), /collector unavailable/);
});

test('unbounded run configuration is rejected before connecting or publishing', async () => {
  const clients = createClients();
  const result = await runRedisPublisherLoadProof({
    clients, env, eventCount: 1000, batchSize: 1, targetRatePerSecond: 0.001,
  });
  assert.equal(result.ok, false);
  assert.equal(clients.gatewayRedis.counter, 0);
  assert.match(result.failed.map(check => check.name).join('\n'), /run duration bounded/);
});

test('Redis publisher load proof publishes to the key shape the publisher ACL grants', async () => {
  const runProof = async (keySchema) => {
    const clients = createClients();
    const result = await runRedisPublisherLoadProof({
      clients,
      env,
      runId: `load-proof-${keySchema ?? 'default'}`,
      keySchema,
      tenantId: 'tenant-one',
      eventCount: 4,
      batchSize: 4,
      cameraCount: 2,
      targetRatePerSecond: 1000,
      pollTimeoutMs: 10,
      pollIntervalMs: 1,
      maxP95VisibilityMs: 1000,
      maxErrorRate: 0,
    });
    return { result, streams: [...clients.gatewayRedis.streamsWritten] };
  };

  // A v2 publisher's ACL denies the v1 key with NOPERM, so no load evidence exists at all.
  const v2 = await runProof('v2');
  assert.equal(v2.result.ok, true);
  assert.deepEqual(v2.streams, ['tenant:tenant-one:publisher:redis_load_writer:img:stream']);
  assert.equal(v2.result.summary.keySchema, 'v2');

  const v1 = await runProof(undefined);
  assert.equal(v1.result.ok, true);
  assert.deepEqual(v1.streams, ['tenant:tenant-one:img:stream']);
  assert.equal(v1.result.summary.keySchema, 'v1');
});

test('Redis publisher load proof fails closed on an unknown key schema', async () => {
  const result = await runRedisPublisherLoadProof({
    clients: createClients(),
    env,
    runId: 'load-proof-bad-schema',
    keySchema: 'v22',
  });

  assert.equal(result.ok, false);
  assert.match(result.failed.map((check) => check.name).join('\n'), /key schema is v1 or v2/u);
});

test('Redis publisher load proof fails closed on a blank key schema, unlike an absent one', async () => {
  // Absent is a pre-WI-1 publisher and is v1 by definition. Blank is an operator who passed
  // `--key-schema` and lost the value: coercing that to v1 would run and record a v1 load
  // proof for a publisher whose ACL may only grant the v2 key shape.
  for (const keySchema of ['', '   ']) {
    const result = await runRedisPublisherLoadProof({
      clients: createClients(),
      env,
      runId: 'load-proof-blank-schema',
      keySchema,
    });

    assert.equal(result.ok, false);
    assert.match(result.failed.map((check) => check.name).join('\n'), /key schema is v1 or v2/u);
  }
});

test('Redis publisher load proof requires explicit live run or injected clients', async () => {
  const result = await runRedisPublisherLoadProof({
    env: {},
    runId: 'missing-load-inputs',
  });

  assert.equal(result.ok, false);
  assert.match(
    result.failed.map((check) => check.name).join('\n'),
    /live load proof explicitly enabled/u,
  );
  assert.match(
    result.failed.map((check) => check.name).join('\n'),
    /VEYVIZ_REDIS_PUBLISHER_LOAD_REDIS_URL configured/u,
  );
});
