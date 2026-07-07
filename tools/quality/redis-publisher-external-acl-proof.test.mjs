import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  parseRedisPublisherExternalAclProofArgs,
  runRedisPublisherExternalAclProof,
} from './redis-publisher-external-acl-proof.mjs';

function fieldArrayToMap(fields) {
  const map = {};
  for (let index = 0; index < fields.length; index += 2) {
    map[String(fields[index])] = String(fields[index + 1] ?? '');
  }
  return map;
}

class FakeRedis {
  constructor(redisUrl, options = {}) {
    this.redisUrl = redisUrl;
    this.options = options;
    this.entries = [];
    this.counter = 0;
  }

  async connect() {
    return undefined;
  }

  async ping() {
    return 'PONG';
  }

  async xadd(stream, ...args) {
    const starIndex = args.findIndex((arg) => arg === '*');
    const fields = starIndex >= 0 ? args.slice(starIndex + 1).map(String) : args.map(String);
    const fieldMap = fieldArrayToMap(fields);
    const payload = JSON.parse(fieldMap.meta || '{}');
    const username = new URL(this.redisUrl).username;
    const tenantId = username.includes('kgf') ? 'kgf-studio' : 'pukalakkatt-builders';

    if (!stream.startsWith(`tenant:${tenantId}:`)) {
      throw new Error('NOPERM this user has no permissions to access one of the keys');
    }
    if (payload.tenant_id && payload.tenant_id !== tenantId) {
      throw new Error('NOPERM tenant payload mismatch');
    }

    this.counter += 1;
    const id = `${1710000000000 + this.counter}-0`;
    this.entries.push({ stream, id, fields });
    return id;
  }

  async quit() {
    return 'OK';
  }
}

class PermissiveRedis extends FakeRedis {
  async xadd(stream, ...args) {
    this.counter += 1;
    const id = `${1710000000000 + this.counter}-0`;
    this.entries.push({ stream, id, fields: args.map(String) });
    return id;
  }
}

const tenantMatrix = [
  {
    key: 'kgf',
    tenantId: 'kgf-studio',
    redisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_KGF_URL',
    allowedStream: 'tenant:kgf-studio:analytics:lnpr',
    rawStream: 'analytics:lnpr',
    payload: {
      kind: 'lnpr_data',
      tenant_id: 'kgf-studio',
      data: [{ plate_text: 'CANARY01' }],
    },
  },
  {
    key: 'pukalakkatt',
    tenantId: 'pukalakkatt-builders',
    redisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_PUKALAKKATT_URL',
    allowedStream: 'tenant:pukalakkatt-builders:img:stream',
    rawStream: 'img:stream',
    payload: {
      kind: 'occupancy',
      tenant_id: 'pukalakkatt-builders',
      people_count: 1,
    },
  },
];

const env = {
  VEYVIZ_REDIS_PUBLISHER_KGF_URL: 'rediss://redis_kgf_writer:super-secret@example.test:16379/0',
  VEYVIZ_REDIS_PUBLISHER_PUKALAKKATT_URL:
    'rediss://redis_pukalakkatt_writer:super-secret@example.test:16379/0',
  VEYVIZ_REDIS_PUBLISHER_CA_CERT_TEXT:
    '-----BEGIN CERTIFICATE-----\ntest\n-----END CERTIFICATE-----',
};

test('external ACL proof passes for allowed writes and denied cross-tenant/raw writes', async () => {
  const result = await runRedisPublisherExternalAclProof({
    tenantMatrix,
    env,
    ClientCtor: FakeRedis,
    caCertTextEnv: 'VEYVIZ_REDIS_PUBLISHER_CA_CERT_TEXT',
    runId: 'test-run',
  });

  assert.equal(result.ok, true);
  assert.deepEqual(
    result.checks.map((check) => check.name),
    [
      'live mutation explicitly enabled',
      'tenant matrix has at least two entries',
      'tenant matrix entry 1 complete',
      'VEYVIZ_REDIS_PUBLISHER_KGF_URL configured',
      'tenant matrix entry 2 complete',
      'VEYVIZ_REDIS_PUBLISHER_PUKALAKKATT_URL configured',
      'Redis CA material configured',
      'kgf external TLS ping',
      'kgf allowed tenant-scoped XADD',
      'pukalakkatt external TLS ping',
      'pukalakkatt allowed tenant-scoped XADD',
      'kgf wrong-tenant ACL denial',
      'kgf raw shared stream ACL denial',
      'pukalakkatt wrong-tenant ACL denial',
      'pukalakkatt raw shared stream ACL denial',
    ],
  );
  assert.doesNotMatch(JSON.stringify(result), /super-secret/u);
  assert.doesNotMatch(JSON.stringify(result), /rediss:\/\/[^:]+:super-secret/u);
  assert.equal(result.tenants[0].redactedUrl.includes('%3Credacted%3E'), true);
});

test('external ACL proof fails closed when wrong-tenant ACL write succeeds', async () => {
  const result = await runRedisPublisherExternalAclProof({
    tenantMatrix,
    env,
    ClientCtor: PermissiveRedis,
    caCertTextEnv: 'VEYVIZ_REDIS_PUBLISHER_CA_CERT_TEXT',
    runId: 'acl-drift',
  });

  assert.equal(result.ok, false);
  assert.match(result.failed.map((check) => check.name).join('\n'), /wrong-tenant ACL denial/u);
});

test('external ACL proof requires at least two tenant publishers', async () => {
  const result = await runRedisPublisherExternalAclProof({
    tenantMatrix: tenantMatrix.slice(0, 1),
    env,
    ClientCtor: FakeRedis,
    caCertTextEnv: 'VEYVIZ_REDIS_PUBLISHER_CA_CERT_TEXT',
    runId: 'missing-tenant',
  });

  assert.equal(result.ok, false);
  assert.match(
    result.failed.map((check) => check.name).join('\n'),
    /tenant matrix has at least two entries/u,
  );
});

test('CLI parser accepts pnpm forwarded double dash before options', () => {
  const options = parseRedisPublisherExternalAclProofArgs(['--', '--json']);

  assert.equal(options.json, true);
});
