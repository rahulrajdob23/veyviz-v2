import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RedisLiveControlStore } from './live-control-store.ts';

class TestRedis {
  values = new Map<string, string>();

  async get(key: string) {
    return this.values.get(key) || null;
  }

  async set(key: string, value: string) {
    this.values.set(key, value);
    return 'OK';
  }

  async eval(
    _script: string,
    _keyCount: number,
    currentKey: string,
    legacyKey: string,
    reservationKey: string,
    leasePrefix: string,
    candidate: string,
    _ttlMs: string,
    _reservationTtlMs: string,
    tenantId: string,
    kind: string,
  ) {
    const current = this.values.get(currentKey);
    const legacy = this.values.get(legacyKey);
    const isLive = (mapping: string | undefined) => {
      if (!mapping) return undefined;
      const raw = this.values.get(`${leasePrefix}${mapping}`);
      if (raw) {
        try {
          const lease = JSON.parse(raw);
          if (lease.tenantId === tenantId && (!lease.kind || lease.kind === kind)) return mapping;
        } catch {}
      }
      return this.values.get(reservationKey) === mapping ? mapping : undefined;
    };
    const winner = (isLive(current) && current) || (isLive(legacy) && legacy);
    if (winner) {
      this.values.set(currentKey, winner);
      if (legacy) this.values.delete(legacyKey);
      return winner;
    }
    this.values.set(currentKey, candidate);
    this.values.set(reservationKey, candidate);
    if (legacy) this.values.delete(legacyKey);
    return candidate;
  }
}

describe('RedisLiveControlStore cutover compatibility', () => {
  it('adopts pre-extraction lease rows and legacy idempotency keys', async () => {
    const values = new Map<string, string>();
    values.set(
      'live:viewer-hd:lease:tenant-a:vhd_legacy',
      JSON.stringify({
        leaseId: 'vhd_legacy',
        tenantId: 'tenant-a',
        agentId: 'agent-a',
        cameraId: 'cam-a',
        ownerSubject: 'viewer-a',
        principalType: 'user',
        surfaceId: 'surface-a',
        tabId: 'tab-a',
        idempotencyKey: 'retry-a',
        purpose: 'active_playback',
        targetWarmLevel: 'hevc',
        expiresAt: Date.now() + 60_000,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );
    values.set('live:viewer-hd:idempotency:tenant-a:viewer-a:retry-a', 'vhd_legacy');
    const redis = {
      get: async (key: string) => values.get(key) || null,
    };
    const store = new RedisLiveControlStore(() => redis as never);

    const lease = await store.getLease('hd', 'tenant-a', 'vhd_legacy');
    const id = await store.getIdempotentLeaseId('hd', 'tenant-a', 'viewer-a', 'retry-a');

    assert.equal(lease?.kind, 'hd');
    assert.equal(lease?.tenantId, 'tenant-a');
    assert.equal(id, 'vhd_legacy');
  });

  it('atomically reclaims a stale current idempotency mapping', async () => {
    const redis = new TestRedis();
    const store = new RedisLiveControlStore(() => redis as never);
    await store.setIdempotentLeaseId(
      'hd',
      'tenant-a',
      'viewer-a',
      'retry-a',
      'vhd_missing',
      Date.now() + 60_000,
    );

    const winner = await store.claimIdempotentLeaseId(
      'hd',
      'tenant-a',
      'viewer-a',
      'retry-a',
      'vhd_replacement',
      Date.now() + 60_000,
    );

    assert.equal(winner, 'vhd_replacement');
    assert.equal(
      await store.getIdempotentLeaseId('hd', 'tenant-a', 'viewer-a', 'retry-a'),
      'vhd_replacement',
    );
  });

  it('atomically reclaims a mapping whose lease payload is invalid', async () => {
    const redis = new TestRedis();
    const store = new RedisLiveControlStore(() => redis as never);
    await store.setIdempotentLeaseId(
      'hd',
      'tenant-a',
      'viewer-a',
      'retry-a',
      'vhd_invalid',
      Date.now() + 60_000,
    );
    redis.values.set('live:viewer-hd:lease:tenant-a:vhd_invalid', '{invalid-json');

    const winner = await store.claimIdempotentLeaseId(
      'hd',
      'tenant-a',
      'viewer-a',
      'retry-a',
      'vhd_replacement',
      Date.now() + 60_000,
    );

    assert.equal(winner, 'vhd_replacement');
  });

  it('atomically reclaims a stale legacy mapping without crossing tenants', async () => {
    const redis = new TestRedis();
    redis.values.set('live:viewer-hd:idempotency:tenant-a:viewer-a:retry-a', 'vhd_missing');
    redis.values.set(
      'live:viewer-hd:lease:tenant-b:vhd_missing',
      JSON.stringify({ tenantId: 'tenant-b' }),
    );
    const store = new RedisLiveControlStore(() => redis as never);

    const winner = await store.claimIdempotentLeaseId(
      'hd',
      'tenant-a',
      'viewer-a',
      'retry-a',
      'vhd_replacement',
      Date.now() + 60_000,
    );

    assert.equal(winner, 'vhd_replacement');
    assert.equal(redis.values.has('live:viewer-hd:idempotency:tenant-a:viewer-a:retry-a'), false);
  });

  it('keeps the first in-flight claimant as the concurrent winner', async () => {
    const redis = new TestRedis();
    const store = new RedisLiveControlStore(() => redis as never);

    const [first, second] = await Promise.all([
      store.claimIdempotentLeaseId(
        'hd',
        'tenant-a',
        'viewer-a',
        'retry-a',
        'vhd_first',
        Date.now() + 60_000,
      ),
      store.claimIdempotentLeaseId(
        'hd',
        'tenant-a',
        'viewer-a',
        'retry-a',
        'vhd_second',
        Date.now() + 60_000,
      ),
    ]);

    assert.equal(first, 'vhd_first');
    assert.equal(second, 'vhd_first');
  });
});
