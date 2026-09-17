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
  }

  addEntry(stream, fields) {
    const entries = this.streams.get(stream) || [];
    entries.push([`${1710000000000 + entries.length}-0`, fields]);
    this.streams.set(stream, entries);
  }

  async xrevrange(stream) {
    return [...(this.streams.get(stream) || [])].reverse();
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
