import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { runRedisPublisherSingleTenantExternalProof } from './redis-publisher-single-tenant-external-proof.mjs';

function tempCaFile() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'redis-publisher-single-ca-'));
  const file = path.join(dir, 'veyviz-redis-ca.crt');
  writeFileSync(file, '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----\n');
  return { dir, file };
}

function fieldsToMap(fields) {
  const map = {};
  for (let index = 0; index < fields.length; index += 2) {
    map[String(fields[index])] = String(fields[index + 1] ?? '');
  }
  return map;
}

function mapToFields(map) {
  return Object.entries(map).flatMap(([key, value]) => [key, String(value)]);
}

function createFakeRedis() {
  const state = {
    nextId: 1000,
    internal: new Map(),
    deadLetter: new Map(),
  };

  function push(map, stream, fields) {
    const id = `${state.nextId++}-0`;
    const list = map.get(stream) || [];
    list.push([id, mapToFields(fields)]);
    map.set(stream, list);
    return id;
  }

  class FakeRedis {
    constructor(url) {
      this.url = String(url || '');
    }

    async connect() {}

    async ping() {
      return 'PONG';
    }

    async xadd(stream, ...args) {
      const fields = fieldsToMap(args.slice(args.indexOf('*') + 1));
      if (this.url.includes('external')) {
        const match = String(stream).match(
          /^tenant:([^:]+):(?:publisher:(redis_[a-z0-9_]+):)?(.+)$/u,
        );
        if (!match) {
          const error = new Error('NOPERM raw stream denied');
          error.command = { name: 'xadd' };
          throw error;
        }
        const [, streamTenant, keyOwner, internalStream] = match;
        if (streamTenant !== 'tenant-one') {
          throw new Error('NOPERM wrong tenant denied');
        }
        // A v2 grant only covers the writer's own publisher prefix.
        if (keyOwner && keyOwner !== 'redis_tenant_one_writer') {
          throw new Error('NOPERM foreign publisher prefix denied');
        }
        const sourceMessageId = `${state.nextId++}-0`;
        const meta = JSON.parse(fields.meta || '{}');
        if (meta.tenant_id !== streamTenant) {
          push(state.deadLetter, `tenant:${streamTenant}:redis-publisher:dead-letter`, {
            reason: 'payload_tenant_mismatch',
            publisher_username: fields.publisher_username,
            source_stream: stream,
            source_message_id: sourceMessageId,
            publisher_id: 'tenant-one-ai',
            payload_tenant_id: meta.tenant_id,
          });
          return sourceMessageId;
        }
        push(state.internal, internalStream, {
          publisher_id: 'tenant-one-ai',
          source_stream: stream,
          source_message_id: sourceMessageId,
          publisher_username: fields.publisher_username,
          meta: fields.meta,
        });
        return sourceMessageId;
      }
      throw new Error(`unexpected xadd on ${this.url}`);
    }

    async xrevrange(stream, _max, _min, _countKeyword, count) {
      const source = this.url.includes('dead') ? state.deadLetter : state.internal;
      return [...(source.get(stream) || [])].reverse().slice(0, Number(count || 100));
    }

    async quit() {}

    disconnect() {}
  }

  return FakeRedis;
}

test('single-tenant external proof writes tenant streams and verifies bridge results', async () => {
  const { dir, file } = tempCaFile();
  try {
    const result = await runRedisPublisherSingleTenantExternalProof({
      runLive: true,
      runId: 'proof-run',
      tenantId: 'tenant-one',
      wrongTenantId: 'tenant-two',
      publisherId: 'tenant-one-ai',
      expectedHost: 'redis.tailnet.test',
      expectedPort: '16379',
      expectedUsername: 'redis_tenant_one_writer',
      env: {
        VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL:
          'rediss://redis_tenant_one_writer:secret@redis.tailnet.test:16379/0?kind=external',
        VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE: file,
        VEYVIZ_REDIS_PUBLISHER_INTERNAL_REDIS_URL: 'redis://internal',
        VEYVIZ_REDIS_PUBLISHER_DEAD_LETTER_REDIS_URL: 'redis://dead',
      },
      ClientCtor: createFakeRedis(),
      pollTimeoutMs: 100,
      pollIntervalMs: 1,
    });

    assert.equal(result.ok, true);
    assert.equal(result.writes.length, 5);
    assert.equal(
      result.denials.every((item) => item.denied),
      true,
    );
    assert.equal(result.internalForwarding.length, 5);
    assert.equal(
      result.internalForwarding.every((item) => item.forwarded),
      true,
    );
    assert.equal(result.deadLetter.reason, 'payload_tenant_mismatch');
    assert.equal(result.tlsServername, 'redis.tailnet.test');
    assert.equal(JSON.stringify(result).includes('secret'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('single-tenant external proof writes the publisher-scoped keys a v2 ACL grants', async () => {
  const { dir, file } = tempCaFile();
  try {
    const result = await runRedisPublisherSingleTenantExternalProof({
      runLive: true,
      runId: 'proof-run-v2',
      tenantId: 'tenant-one',
      wrongTenantId: 'tenant-two',
      publisherId: 'tenant-one-ai',
      expectedHost: 'redis.tailnet.test',
      expectedPort: '16379',
      expectedUsername: 'redis_tenant_one_writer',
      keySchema: 'v2',
      env: {
        VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL:
          'rediss://redis_tenant_one_writer:secret@redis.tailnet.test:16379/0?kind=external',
        VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE: file,
        VEYVIZ_REDIS_PUBLISHER_INTERNAL_REDIS_URL: 'redis://internal',
        VEYVIZ_REDIS_PUBLISHER_DEAD_LETTER_REDIS_URL: 'redis://dead',
      },
      ClientCtor: createFakeRedis(),
      pollTimeoutMs: 100,
      pollIntervalMs: 1,
    });

    assert.equal(result.ok, true);
    assert.equal(result.target.keySchema, 'v2');
    // The v1 key is exactly what this publisher's ACL denies, so it must never be written.
    assert.equal(
      result.writes.every((write) =>
        write.externalStream.startsWith('tenant:tenant-one:publisher:redis_tenant_one_writer:'),
      ),
      true,
    );
    assert.equal(
      result.internalForwarding.every((item) => item.forwarded),
      true,
    );
    assert.equal(result.deadLetter.reason, 'payload_tenant_mismatch');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('single-tenant external proof fails closed on an unknown key schema', async () => {
  const { dir, file } = tempCaFile();
  try {
    const result = await runRedisPublisherSingleTenantExternalProof({
      runLive: true,
      runId: 'proof-run-bad-schema',
      tenantId: 'tenant-one',
      wrongTenantId: 'tenant-two',
      publisherId: 'tenant-one-ai',
      expectedHost: 'redis.tailnet.test',
      expectedPort: '16379',
      expectedUsername: 'redis_tenant_one_writer',
      keySchema: 'v22',
      env: {
        VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL:
          'rediss://redis_tenant_one_writer:secret@redis.tailnet.test:16379/0?kind=external',
        VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE: file,
      },
      ClientCtor: createFakeRedis(),
    });

    assert.equal(result.ok, false);
    assert.deepEqual(
      result.failed.map((check) => check.name),
      ['key schema is v1 or v2'],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('single-tenant external proof fails closed on a blank key schema, unlike an absent one', async () => {
  const { dir, file } = tempCaFile();
  const run = (overrides) =>
    runRedisPublisherSingleTenantExternalProof({
      runLive: true,
      runId: 'proof-run-blank-schema',
      tenantId: 'tenant-one',
      wrongTenantId: 'tenant-two',
      publisherId: 'tenant-one-ai',
      expectedHost: 'redis.tailnet.test',
      expectedPort: '16379',
      expectedUsername: 'redis_tenant_one_writer',
      env: {
        VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL:
          'rediss://redis_tenant_one_writer:secret@redis.tailnet.test:16379/0?kind=external',
        VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE: file,
        VEYVIZ_REDIS_PUBLISHER_INTERNAL_REDIS_URL: 'redis://internal',
        VEYVIZ_REDIS_PUBLISHER_DEAD_LETTER_REDIS_URL: 'redis://dead',
      },
      ClientCtor: createFakeRedis(),
      pollTimeoutMs: 100,
      pollIntervalMs: 1,
      ...overrides,
    });

  try {
    // Blank is an operator who passed `--key-schema` and lost the value. Coerced to v1 it
    // would write v1 keys and stamp the evidence v1 for a publisher that may be v2.
    for (const keySchema of ['', '   ']) {
      const blank = await run({ keySchema });
      assert.equal(blank.ok, false);
      assert.deepEqual(
        blank.failed.map((check) => check.name),
        ['key schema is v1 or v2'],
      );
    }

    // Absent is a pre-WI-1 publisher and stays v1 by definition.
    const absent = await run({});
    assert.equal(absent.target.keySchema, 'v1');
    assert.equal(
      absent.failed.some((check) => check.name === 'key schema is v1 or v2'),
      false,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('single-tenant external proof fails closed without explicit live flag', async () => {
  const { dir, file } = tempCaFile();
  try {
    const result = await runRedisPublisherSingleTenantExternalProof({
      tenantId: 'tenant-one',
      wrongTenantId: 'tenant-two',
      env: {
        VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL:
          'rediss://redis_tenant_one_writer:secret@redis.tailnet.test:16379/0?kind=external',
        VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE: file,
      },
      expectedHost: 'redis.tailnet.test',
      expectedPort: '16379',
      expectedUsername: 'redis_tenant_one_writer',
      ClientCtor: createFakeRedis(),
    });

    assert.equal(result.ok, false);
    assert.deepEqual(
      result.failed.map((check) => check.name),
      ['live mutation explicitly enabled'],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('single-tenant external proof requires expected handoff metadata before connecting', async () => {
  const { dir, file } = tempCaFile();
  let constructed = false;
  class FakeRedis {
    constructor() {
      constructed = true;
    }
  }

  try {
    const result = await runRedisPublisherSingleTenantExternalProof({
      runLive: true,
      tenantId: 'tenant-one',
      wrongTenantId: 'tenant-two',
      env: {
        VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL:
          'rediss://redis_tenant_one_writer:secret@redis.tailnet.test:16379/0?kind=external',
        VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE: file,
      },
      ClientCtor: FakeRedis,
    });

    assert.equal(result.ok, false);
    assert.equal(constructed, false);
    assert.deepEqual(
      result.failed.map((check) => check.name),
      [
        'expected Redis handoff host supplied',
        'expected Redis handoff port supplied',
        'expected Redis handoff username supplied',
      ],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
