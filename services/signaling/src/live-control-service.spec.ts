import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LiveControlError, LiveControlService } from './live-control-service.ts';
import type { LiveControlLease, LiveControlStore, LiveLeaseKind } from './live-control-types.ts';

class MemoryStore implements LiveControlStore {
  leases = new Map<string, LiveControlLease>();
  idempotency = new Map<string, string>();
  cameras = new Map<string, Map<string, number>>();
  reservations = new Set<string>();
  claimSawMissingCandidate = false;

  async getLease(kind: LiveLeaseKind, tenantId: string, leaseId: string) {
    return this.leases.get(`${kind}:${tenantId}:${leaseId}`) || null;
  }
  async setLease(lease: LiveControlLease) {
    this.leases.set(`${lease.kind}:${lease.tenantId}:${lease.leaseId}`, lease);
  }
  async deleteLease(kind: LiveLeaseKind, tenantId: string, leaseId: string) {
    this.leases.delete(`${kind}:${tenantId}:${leaseId}`);
  }
  async getIdempotentLeaseId(
    kind: LiveLeaseKind,
    tenantId: string,
    ownerSubject: string,
    key: string,
  ) {
    return this.idempotency.get(`${kind}:${tenantId}:${ownerSubject}:${key}`) || null;
  }
  async claimIdempotentLeaseId(
    kind: LiveLeaseKind,
    tenantId: string,
    ownerSubject: string,
    key: string,
    leaseId: string,
  ) {
    const storeKey = `${kind}:${tenantId}:${ownerSubject}:${key}`;
    if (!this.leases.has(`${kind}:${tenantId}:${leaseId}`)) {
      this.claimSawMissingCandidate = true;
    }
    const existing = this.idempotency.get(storeKey);
    if (
      existing &&
      (this.leases.has(`${kind}:${tenantId}:${existing}`) || this.reservations.has(storeKey))
    ) {
      return existing;
    }
    this.idempotency.set(storeKey, leaseId);
    this.reservations.add(storeKey);
    return leaseId;
  }
  async setIdempotentLeaseId(
    kind: LiveLeaseKind,
    tenantId: string,
    ownerSubject: string,
    key: string,
    leaseId: string,
  ) {
    this.idempotency.set(`${kind}:${tenantId}:${ownerSubject}:${key}`, leaseId);
  }
  async addCameraLease(lease: LiveControlLease) {
    const key = `${lease.kind}:${lease.tenantId}:${lease.agentId}:${lease.cameraId}`;
    const camera = this.cameras.get(key) || new Map<string, number>();
    camera.set(lease.leaseId, lease.expiresAt);
    this.cameras.set(key, camera);
  }
  async removeCameraLease(lease: LiveControlLease) {
    this.cameras
      .get(`${lease.kind}:${lease.tenantId}:${lease.agentId}:${lease.cameraId}`)
      ?.delete(lease.leaseId);
  }
  async pruneCameraLeases(
    kind: LiveLeaseKind,
    tenantId: string,
    agentId: string,
    cameraId: string,
    nowMs: number,
  ) {
    const camera = this.cameras.get(`${kind}:${tenantId}:${agentId}:${cameraId}`);
    for (const [id, expiry] of camera || []) {
      if (expiry <= nowMs) camera?.delete(id);
    }
  }
  async listCameraLeaseIds(
    kind: LiveLeaseKind,
    tenantId: string,
    agentId: string,
    cameraId: string,
    nowMs: number,
  ) {
    return [...(this.cameras.get(`${kind}:${tenantId}:${agentId}:${cameraId}`) || [])]
      .filter(([, expiry]) => expiry > nowMs)
      .map(([id]) => id);
  }
}

class StaleWinnerStore extends MemoryStore {
  private firstClaim = true;

  override async claimIdempotentLeaseId(
    kind: LiveLeaseKind,
    tenantId: string,
    ownerSubject: string,
    key: string,
    leaseId: string,
  ) {
    if (this.firstClaim) {
      this.firstClaim = false;
      return 'dead-winner';
    }
    return await super.claimIdempotentLeaseId(kind, tenantId, ownerSubject, key, leaseId);
  }
}

const identity = {
  tenantId: 'tenant-a',
  ownerSubject: 'viewer-a',
  principalType: 'user' as const,
};

describe('signaling live-control authority', () => {
  it('makes HD create retries idempotent and publishes connector demand once', async () => {
    const store = new MemoryStore();
    const published: unknown[] = [];
    const service = new LiveControlService(
      store,
      async (message) => {
        published.push(message);
      },
      () => 1_000,
    );
    const input = {
      agentId: 'agent-a',
      cameraId: 'cam-a',
      idempotencyKey: 'retry-1',
      ttlSec: 120,
    };

    const first = await service.createHd(input, identity);
    const retry = await service.createHd(input, identity);

    assert.equal(retry.leaseId, first.leaseId);
    assert.equal(retry.activeLeaseCount, 1);
    assert.equal(published.length, 1);
  });

  it('keeps concurrent HD creates idempotent and publishes once', async () => {
    const store = new MemoryStore();
    const published: unknown[] = [];
    const service = new LiveControlService(
      store,
      async (message) => published.push(message),
      () => 1_000,
    );
    const input = {
      agentId: 'agent-a',
      cameraId: 'cam-a',
      idempotencyKey: 'concurrent-retry',
    };

    const [first, second] = await Promise.all([
      service.createHd(input, identity),
      service.createHd(input, identity),
    ]);

    assert.equal(second.leaseId, first.leaseId);
    assert.equal(store.leases.size, 1);
    assert.equal(published.length, 1);
    assert.equal(store.claimSawMissingCandidate, false);
  });

  it('reclaims a dead in-flight HD winner within the startup budget', async () => {
    const store = new StaleWinnerStore();
    const published: unknown[] = [];
    const service = new LiveControlService(
      store,
      async (message) => published.push(message),
      () => 1_000,
    );

    const lease = await service.createHd(
      { agentId: 'agent-a', cameraId: 'cam-a', idempotencyKey: 'dead-winner-retry' },
      identity,
    );

    assert.match(lease.leaseId, /^vhd_[0-9a-f]+$/);
    assert.equal(store.leases.size, 1);
    assert.equal(published.length, 1);
  });

  it('enforces owner subject and does not reveal cross-tenant leases', async () => {
    const service = new LiveControlService(
      new MemoryStore(),
      async () => undefined,
      () => 1_000,
    );
    const lease = await service.createHd({ agentId: 'agent-a', cameraId: 'cam-a' }, identity);

    await assert.rejects(
      () => service.renewHd(lease.leaseId, {}, { ...identity, ownerSubject: 'viewer-b' }),
      (error: unknown) =>
        error instanceof LiveControlError && error.code === 'lease_owner_mismatch',
    );
    const crossTenant = await service.leaseContext('hd', 'tenant-b', lease.leaseId, 'viewer-a');
    assert.equal(crossTenant.state, 'missing');
  });

  it('keeps connector demand until the last HD lease is released', async () => {
    const published: Array<{ payload: { hd_forward: boolean } }> = [];
    const service = new LiveControlService(
      new MemoryStore(),
      async (message) => published.push(message),
      () => 1_000,
    );
    const first = await service.createHd(
      { agentId: 'agent-a', cameraId: 'cam-a', idempotencyKey: 'one' },
      identity,
    );
    const second = await service.createHd(
      { agentId: 'agent-a', cameraId: 'cam-a', idempotencyKey: 'two' },
      identity,
    );
    const releasedFirst = await service.releaseHd(first.leaseId, {}, identity);
    const releasedSecond = await service.releaseHd(second.leaseId, {}, identity);

    assert.equal(releasedFirst.connectorDesired, true);
    assert.equal(releasedFirst.controlSent, false);
    assert.equal(releasedSecond.connectorDesired, false);
    assert.equal(releasedSecond.controlSent, true);
    assert.equal(published.at(-1)?.payload.hd_forward, false);
  });

  it('prunes expired SD demand and keeps retry create idempotent', async () => {
    let now = 1_000;
    const service = new LiveControlService(
      new MemoryStore(),
      async () => undefined,
      () => now,
    );
    const input = {
      agentId: 'agent-a',
      cameraId: 'cam-a',
      idempotencyKey: 'sd-retry',
      ttlSec: 2,
    };
    const first = await service.createSd(input, identity);
    const retry = await service.createSd(input, identity);
    assert.equal(retry.leaseId, first.leaseId);
    assert.deepEqual(
      await service.demandSourcePaths('sd_h264', [
        {
          tenantId: 'tenant-a',
          agentId: 'agent-a',
          cameraId: 'cam-a',
          sourcePath: 'tenants/tenant-a/agents/agent-a/cam-a/sd',
        },
      ]),
      ['tenants/tenant-a/agents/agent-a/cam-a/sd'],
    );

    now = 4_000;
    assert.deepEqual(
      await service.demandSourcePaths('sd_h264', [
        {
          tenantId: 'tenant-a',
          agentId: 'agent-a',
          cameraId: 'cam-a',
          sourcePath: 'tenants/tenant-a/agents/agent-a/cam-a/sd',
        },
      ]),
      [],
    );
  });
});
