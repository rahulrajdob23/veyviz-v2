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
  }

  async xadd(stream, ...args) {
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
