import assert from 'node:assert/strict';
import { test } from 'node:test';

import { runRedisPublisherLiveCanary } from './redis-publisher-live-canary.mjs';

function fieldArrayToMap(fields) {
  const map = {};
  for (let index = 0; index < fields.length; index += 2) {
    map[String(fields[index])] = String(fields[index + 1] ?? '');
  }
  return map;
}

function streamInternalName(stream) {
  const prefix = 'tenant:';
  if (!stream.startsWith(prefix)) return stream;
  const remainder = stream.slice(prefix.length);
  const separatorIndex = remainder.indexOf(':');
  if (separatorIndex < 0) return stream;
  const afterTenant = remainder.slice(separatorIndex + 1);
  // Mirrors the bridge: a v2 key carries `publisher:<username>:` before the internal stream.
  const v2 = /^publisher:redis_[a-z0-9_]+:(.+)$/u.exec(afterTenant);
  return v2 ? v2[1] : afterTenant;
}

function extractXaddFields(args) {
  const starIndex = args.findIndex((arg) => arg === '*');
  return starIndex < 0 ? [] : args.slice(starIndex + 1).map(String);
}

class FakeRedis {
  constructor() {
    this.streams = new Map();
    this.counter = 0;
  }

  addEntry(stream, fields) {
    this.counter += 1;
    const id = `${1710000000000 + this.counter}-0`;
    const entries = this.streams.get(stream) || [];
    entries.push([id, fields]);
    this.streams.set(stream, entries);
    return id;
  }

  async xrevrange(stream) {
    return [...(this.streams.get(stream) || [])].reverse();
  }

  async quit() {
    return 'OK';
  }
}

class FakeGatewayRedis extends FakeRedis {
  constructor({ tenantId, wrongTenantId, internalRedis, deadLetterRedis, denyAcl = true }) {
    super();
    this.tenantId = tenantId;
    this.wrongTenantId = wrongTenantId;
    this.internalRedis = internalRedis;
    this.deadLetterRedis = deadLetterRedis;
    this.denyAcl = denyAcl;
  }

  async xadd(stream, ...args) {
    if (
      this.denyAcl &&
      (!stream.startsWith('tenant:') || stream.startsWith(`tenant:${this.wrongTenantId}:`))
    ) {
      throw new Error('NOPERM this user has no permissions to access one of the keys');
    }

    const fields = extractXaddFields(args);
    const id = this.addEntry(stream, fields);
    const fieldMap = fieldArrayToMap(fields);
    const payload = JSON.parse(fieldMap.meta || '{}');
    const internalStream = streamInternalName(stream);
    if (payload.tenant_id === this.tenantId) {
      this.internalRedis.addEntry(internalStream, [
        'publisher_id',
        `${this.tenantId}-publisher`,
        'source_stream',
        stream,
        'source_message_id',
        id,
        ...fields.filter(
          (field, index) =>
            !(field === 'publisher_username' || fields[index - 1] === 'publisher_username'),
        ),
      ]);
    } else {
      this.deadLetterRedis.addEntry(`tenant:${this.tenantId}:redis-publisher:dead-letter`, [
        'reason',
        'payload_tenant_mismatch',
        'source_stream',
        stream,
        'source_message_id',
        id,
      ]);
    }
    return id;
  }
}

function createClients(options = {}) {
  const internalRedis = new FakeRedis();
  const deadLetterRedis = new FakeRedis();
  return {
    internalRedis,
    deadLetterRedis,
    kgfGateway: new FakeGatewayRedis({
      tenantId: 'kgf-studio',
      wrongTenantId: 'pukalakkatt-builders',
      internalRedis,
      deadLetterRedis,
      denyAcl: options.denyAcl !== false,
    }),
    pukalakkattGateway: new FakeGatewayRedis({
      tenantId: 'pukalakkatt-builders',
      wrongTenantId: 'kgf-studio',
      internalRedis,
      deadLetterRedis,
      denyAcl: true,
    }),
  };
}

const env = {
  VEYVIZ_REDIS_PUBLISHER_KGF_URL:
    'rediss://redis_kgf_ai_writer:super-secret-password@example.test:6379/0',
  VEYVIZ_REDIS_PUBLISHER_PUKALAKKATT_URL:
    'rediss://redis_puk_ai_writer:super-secret-password@example.test:6379/0',
};

test('Redis publisher live canary records safe evidence refs when checks pass', async () => {
  const result = await runRedisPublisherLiveCanary({
    clients: createClients(),
    env,
    runId: 'test-run',
    pollTimeoutMs: 5,
    pollIntervalMs: 1,
    dashboardEvidenceRef: 'OPS-1234',
    externalLoadProofEvidenceRef: 'evidence://ops/redis/load-proof-test',
  });

  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result.evidenceRefs).sort(), [
    'bridge-payload-tenant-rejection',
    'dashboard-api-tenant-visibility-proof',
    'externalLoadProof',
    'kgf-valid-lnpr-write',
    'pukalakkatt-valid-occupancy-write',
    'raw-stream-redis-acl-denial',
    'wrong-tenant-redis-acl-denial',
  ]);
  assert.equal(
    result.evidenceFile.tenantIsolationCanaries['kgf-valid-lnpr-write'].evidenceRef,
    'evidence://ops/redis/test-run/kgf-valid-lnpr-write',
  );
  assert.deepEqual(result.dashboardProofTokens.kgf, {
    tenantId: 'kgf-studio',
    stream: 'analytics:lnpr',
    canaryId: 'kgf-valid-lnpr-write',
    sourceMessageId: '1710000000001-0',
    canaryToken: '1710000000001-0',
  });
  assert.deepEqual(result.dashboardProofTokens.pukalakkatt, {
    tenantId: 'pukalakkatt-builders',
    stream: 'img:stream',
    canaryId: 'pukalakkatt-valid-occupancy-write',
    sourceMessageId: '1710000000001-0',
    canaryToken: '1710000000001-0',
  });
  assert.deepEqual(result.evidenceFile.dashboardProofTokens, result.dashboardProofTokens);
  const serialized = JSON.stringify(result);
  assert.doesNotMatch(serialized, /super-secret-password/u);
  assert.doesNotMatch(serialized, /example\.test/u);
  assert.doesNotMatch(serialized, /rediss:\/\//u);
});

test('Redis publisher live canary accepts an arbitrary tenant matrix', async () => {
  const internalRedis = new FakeRedis();
  const deadLetterRedis = new FakeRedis();
  const clients = {
    internalRedis,
    deadLetterRedis,
    tenantOneGateway: new FakeGatewayRedis({
      tenantId: 'tenant-one',
      wrongTenantId: 'tenant-two',
      internalRedis,
      deadLetterRedis,
    }),
    tenantTwoGateway: new FakeGatewayRedis({
      tenantId: 'tenant-two',
      wrongTenantId: 'tenant-one',
      internalRedis,
      deadLetterRedis,
    }),
  };

  const result = await runRedisPublisherLiveCanary({
    clients,
    env: {
      VEYVIZ_REDIS_PUBLISHER_TENANT_ONE_URL:
        'rediss://redis_tenant_one_writer:super-secret-password@example.test:6379/0',
      VEYVIZ_REDIS_PUBLISHER_TENANT_TWO_URL:
        'rediss://redis_tenant_two_writer:super-secret-password@example.test:6379/0',
    },
    tenantMatrix: [
      {
        key: 'tenantOne',
        label: 'Tenant One',
        tenantId: 'tenant-one',
        redisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_TENANT_ONE_URL',
        gatewayClientKey: 'tenantOneGateway',
        stream: 'analytics:footfall',
        validCanaryId: 'tenant-one-valid-footfall-write',
        payload: {
          kind: 'footfall_data',
          agent_id: 'redis-publisher-canary',
          camera_id: 'redis-publisher-canary-footfall',
          canary: true,
          data: [{ line_id: 'main', count: 2 }],
        },
      },
      {
        key: 'tenantTwo',
        label: 'Tenant Two',
        tenantId: 'tenant-two',
        redisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_TENANT_TWO_URL',
        gatewayClientKey: 'tenantTwoGateway',
        stream: 'img:stream',
        validCanaryId: 'tenant-two-valid-occupancy-write',
        payload: {
          kind: 'occupancy_data',
          agent_id: 'redis-publisher-canary',
          camera_id: 'redis-publisher-canary-occupancy',
          canary: true,
          data: [{ name: 'atrium', occupancy: 7 }],
        },
      },
    ],
    runId: 'matrix-run',
    pollTimeoutMs: 5,
    pollIntervalMs: 1,
    dashboardEvidenceRef: 'OPS-1234',
    externalLoadProofEvidenceRef: 'OPS-5678',
  });

  assert.equal(result.ok, true);
  assert.equal(
    result.evidenceRefs['tenant-one-valid-footfall-write'],
    'evidence://ops/redis/matrix-run/tenant-one-valid-footfall-write',
  );
  assert.equal(
    result.evidenceRefs['tenant-two-valid-occupancy-write'],
    'evidence://ops/redis/matrix-run/tenant-two-valid-occupancy-write',
  );
  assert.equal(result.dashboardProofTokens.tenantOne.tenantId, 'tenant-one');
  assert.equal(result.dashboardProofTokens.tenantTwo.tenantId, 'tenant-two');
  assert.equal(
    result.evidenceFile.additionalTenantCanaries['tenant-one-valid-footfall-write'].status,
    'passed',
  );
  assert.doesNotMatch(JSON.stringify(result), /kgf-studio|pukalakkatt-builders/u);
});

test('Redis publisher live canary fails closed when wrong-tenant ACL write succeeds', async () => {
  const result = await runRedisPublisherLiveCanary({
    clients: createClients({ denyAcl: false }),
    env,
    runId: 'acl-drift',
    pollTimeoutMs: 5,
    pollIntervalMs: 1,
    dashboardEvidenceRef: 'OPS-1234',
    externalLoadProofEvidenceRef: 'OPS-5678',
  });

  assert.equal(result.ok, false);
  assert.match(
    result.failed.map((check) => check.name).join('\n'),
    /wrong-tenant Redis ACL denial/u,
  );
  assert.equal(result.evidenceRefs['wrong-tenant-redis-acl-denial'], undefined);
});

test('Redis publisher live canary requires explicit live run or injected clients', async () => {
  const result = await runRedisPublisherLiveCanary({
    env: {},
    runId: 'missing-inputs',
  });

  assert.equal(result.ok, false);
  assert.match(
    result.failed.map((check) => check.name).join('\n'),
    /live mutation explicitly enabled/u,
  );
  assert.match(
    result.failed.map((check) => check.name).join('\n'),
    /VEYVIZ_REDIS_PUBLISHER_KGF_URL configured/u,
  );
});

function v2TenantMatrix() {
  return [
    {
      key: 'tenantOne',
      label: 'Tenant One',
      tenantId: 'tenant-one',
      redisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_TENANT_ONE_URL',
      gatewayClientKey: 'tenantOneGateway',
      stream: 'analytics:footfall',
      internalStream: 'analytics:footfall',
      validCanaryId: 'tenant-one-valid-footfall-write',
      keySchema: 'v2',
      payload: { kind: 'footfall_data', canary: true, data: [{ line_id: 'main', count: 2 }] },
    },
    {
      key: 'tenantTwo',
      label: 'Tenant Two',
      tenantId: 'tenant-two',
      redisUrlEnv: 'VEYVIZ_REDIS_PUBLISHER_TENANT_TWO_URL',
      gatewayClientKey: 'tenantTwoGateway',
      stream: 'img:stream',
      internalStream: 'img:stream',
      validCanaryId: 'tenant-two-valid-occupancy-write',
      keySchema: 'v2',
      payload: { kind: 'occupancy_data', canary: true, data: [{ name: 'atrium', occupancy: 7 }] },
    },
  ];
}

const v2Env = {
  VEYVIZ_REDIS_PUBLISHER_TENANT_ONE_URL:
    'rediss://redis_tenant_one_writer:super-secret-password@example.test:6379/0',
  VEYVIZ_REDIS_PUBLISHER_TENANT_TWO_URL:
    'rediss://redis_tenant_two_writer:super-secret-password@example.test:6379/0',
};

test('Redis publisher live canary writes publisher-scoped keys for a v2 tenant', async () => {
  const internalRedis = new FakeRedis();
  const deadLetterRedis = new FakeRedis();
  const clients = {
    internalRedis,
    deadLetterRedis,
    tenantOneGateway: new FakeGatewayRedis({
      tenantId: 'tenant-one',
      wrongTenantId: 'tenant-two',
      internalRedis,
      deadLetterRedis,
    }),
    tenantTwoGateway: new FakeGatewayRedis({
      tenantId: 'tenant-two',
      wrongTenantId: 'tenant-one',
      internalRedis,
      deadLetterRedis,
    }),
  };

  const result = await runRedisPublisherLiveCanary({
    clients,
    env: v2Env,
    tenantMatrix: v2TenantMatrix(),
    runId: 'v2-run',
    pollTimeoutMs: 5,
    pollIntervalMs: 1,
    dashboardEvidenceRef: 'OPS-1234',
    externalLoadProofEvidenceRef: 'OPS-5678',
  });

  assert.equal(result.ok, true);
  // A v1 key here is what the ACL of a v2 publisher denies, so it must not appear at all.
  const written = [...clients.tenantOneGateway.streams.keys()];
  assert.ok(
    written.includes('tenant:tenant-one:publisher:redis_tenant_one_writer:analytics:footfall'),
    'expected publisher-scoped v2 key, saw ' + JSON.stringify(written),
  );
  assert.equal(written.includes('tenant:tenant-one:analytics:footfall'), false);
});

test('Redis publisher live canary keeps v1 keys when the tenant matrix says v1', async () => {
  const internalRedis = new FakeRedis();
  const deadLetterRedis = new FakeRedis();
  const clients = {
    internalRedis,
    deadLetterRedis,
    tenantOneGateway: new FakeGatewayRedis({
      tenantId: 'tenant-one',
      wrongTenantId: 'tenant-two',
      internalRedis,
      deadLetterRedis,
    }),
    tenantTwoGateway: new FakeGatewayRedis({
      tenantId: 'tenant-two',
      wrongTenantId: 'tenant-one',
      internalRedis,
      deadLetterRedis,
    }),
  };
  const matrix = v2TenantMatrix().map((tenant) => ({ ...tenant, keySchema: undefined }));

  const result = await runRedisPublisherLiveCanary({
    clients,
    env: v2Env,
    tenantMatrix: matrix,
    runId: 'v1-run',
    pollTimeoutMs: 5,
    pollIntervalMs: 1,
    dashboardEvidenceRef: 'OPS-1234',
    externalLoadProofEvidenceRef: 'OPS-5678',
  });

  assert.equal(result.ok, true);
  assert.ok(
    [...clients.tenantOneGateway.streams.keys()].includes('tenant:tenant-one:analytics:footfall'),
  );
});

test('Redis publisher live canary fails closed on an unknown tenant matrix keySchema', async () => {
  const matrix = v2TenantMatrix();
  matrix[0].keySchema = 'v22';

  const result = await runRedisPublisherLiveCanary({
    env: v2Env,
    tenantMatrix: matrix,
    runId: 'bad-schema-run',
  });

  assert.equal(result.ok, false);
  assert.match(
    result.failed.map((check) => check.detail).join('\n'),
    /keySchema must be v1 or v2/u,
  );
});

test('Redis publisher live canary fails closed on a blank tenant matrix keySchema', async () => {
  // The test above proves an absent keySchema runs as v1. Blank is not absent: it is a
  // matrix entry someone filled in and lost, and coercing it to v1 would have the canary
  // write and record the wrong key shape for that tenant.
  for (const keySchema of ['', '   ']) {
    const matrix = v2TenantMatrix();
    matrix[0].keySchema = keySchema;

    const result = await runRedisPublisherLiveCanary({
      env: v2Env,
      tenantMatrix: matrix,
      runId: 'blank-schema-run',
    });

    assert.equal(result.ok, false);
    assert.match(
      result.failed.map((check) => check.detail).join('\n'),
      /keySchema must be v1 or v2, received <blank>/u,
    );
  }
});
