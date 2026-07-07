import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { runRedisPublisherExternalConnectivityProof } from './redis-publisher-external-connectivity-proof.mjs';

function tempCaFile() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'redis-publisher-ca-'));
  const file = path.join(dir, 'veyviz-redis-ca.crt');
  writeFileSync(file, '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----\n');
  return { dir, file };
}

test('external connectivity proof redacts credentials and proves PING', async () => {
  const { dir, file } = tempCaFile();
  const calls = [];
  class FakeRedis {
    constructor(url, options) {
      calls.push({ url, options });
    }
    async connect() {}
    async ping() {
      return 'PONG';
    }
    async quit() {}
  }

  try {
    const result = await runRedisPublisherExternalConnectivityProof({
      env: {
        VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL:
          'rediss://redis_test_writer:super-secret@veyviz-tenants-redis-publisher.tail4507f4.ts.net:16379/0',
        VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE: file,
      },
      expectedHost: 'veyviz-tenants-redis-publisher.tail4507f4.ts.net',
      expectedPort: '16379',
      expectedUsername: 'redis_test_writer',
      ClientCtor: FakeRedis,
      now: new Date('2026-06-27T00:00:00Z'),
    });

    assert.equal(result.ok, true);
    assert.equal(result.ping, 'PONG');
    assert.equal(result.target.redactedUrl.includes('super-secret'), false);
    assert.equal(JSON.stringify(result).includes('super-secret'), false);
    assert.equal(calls.length, 1);
    assert.equal(
      calls[0].options.tls.servername,
      'veyviz-tenants-redis-publisher.tail4507f4.ts.net',
    );
    assert.equal(calls[0].options.enableReadyCheck, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('external connectivity proof fails closed when Tailnet PING cannot connect', async () => {
  const { dir, file } = tempCaFile();
  class FailingRedis {
    async connect() {
      const error = new Error('connect ETIMEDOUT');
      error.code = 'ETIMEDOUT';
      throw error;
    }
    disconnect() {}
  }

  try {
    const result = await runRedisPublisherExternalConnectivityProof({
      env: {
        VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL:
          'rediss://redis_test_writer:super-secret@veyviz-tenants-redis-publisher.tail4507f4.ts.net:16379/0',
        VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE: file,
      },
      expectedHost: 'veyviz-tenants-redis-publisher.tail4507f4.ts.net',
      expectedPort: '16379',
      expectedUsername: 'redis_test_writer',
      ClientCtor: FailingRedis,
    });

    assert.equal(result.ok, false);
    assert.deepEqual(
      result.failed.map((check) => check.name),
      ['external Redis PING through Tailnet'],
    );
    assert.match(result.failed[0].detail, /ETIMEDOUT:connect ETIMEDOUT/u);
    assert.equal(JSON.stringify(result).includes('super-secret'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('external connectivity proof fails closed when expected handoff metadata is missing', async () => {
  const { dir, file } = tempCaFile();
  let constructed = false;
  class FakeRedis {
    constructor() {
      constructed = true;
    }
  }

  try {
    const result = await runRedisPublisherExternalConnectivityProof({
      env: {
        VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL:
          'rediss://redis_test_writer:super-secret@veyviz-tenants-redis-publisher.tail4507f4.ts.net:16379/0',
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

test('external connectivity proof validates handoff metadata before connecting', async () => {
  const { dir, file } = tempCaFile();
  let constructed = false;
  class FakeRedis {
    constructor() {
      constructed = true;
    }
  }

  try {
    const result = await runRedisPublisherExternalConnectivityProof({
      env: {
        VEYVIZ_REDIS_PUBLISHER_EXTERNAL_URL:
          'rediss://other_writer:super-secret@wrong.tail4507f4.ts.net:16380/0',
        VEYVIZ_REDIS_PUBLISHER_CA_CERT_FILE: file,
      },
      expectedHost: 'veyviz-tenants-redis-publisher.tail4507f4.ts.net',
      expectedPort: '16379',
      expectedUsername: 'redis_test_writer',
      ClientCtor: FakeRedis,
    });

    assert.equal(result.ok, false);
    assert.equal(constructed, false);
    assert.deepEqual(
      result.failed.map((check) => check.name),
      [
        'external Redis URL host matches handoff',
        'external Redis URL port matches handoff',
        'external Redis URL username matches handoff',
      ],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
